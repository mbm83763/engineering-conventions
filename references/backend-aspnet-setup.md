# ASP.NET Core Setup: Pipeline, Database, Logging & Security

What an ASP.NET Core service sets up once. Load it for a new service, or to change one of these parts,
with `backend-setup.md`, which has the rules. An ordinary endpoint needs only `backend-aspnet.md`.

## Table of contents
- [1. Pipeline](#1-pipeline)
- [2. Database](#2-database)
- [3. Logging](#3-logging)
- [4. Security code](#4-security-code)

---

## 1. Pipeline

**Registration order is execution order:** `app.Use...` calls run top to bottom; `UseCors` where the ASP.NET Core docs put it (after `UseRouting`, before `UseAuthentication`).

## 2. Database

`DateTime` values read from `DATETIME2` come back with `Kind = Unspecified`. Register the converter once, for every `DateTime`:

```csharp
// Infrastructure/AppDbContext.cs
protected override void ConfigureConventions(ModelConfigurationBuilder builder)
{
    builder.Properties<DateTime>().HaveConversion<UtcDateTimeConverter>();
    builder.Properties<DateTime?>().HaveConversion<NullableUtcDateTimeConverter>();
}

// Infrastructure/UtcDateTimeConverter.cs — writes must already be UTC; reads are stamped UTC
public sealed class UtcDateTimeConverter() : ValueConverter<DateTime, DateTime>(
    v => UtcDateTime.RequireUtc(v), v => DateTime.SpecifyKind(v, DateTimeKind.Utc));

public sealed class NullableUtcDateTimeConverter() : ValueConverter<DateTime?, DateTime?>(
    v => v.HasValue ? UtcDateTime.RequireUtc(v.Value) : v,
    v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Utc) : v);

public static class UtcDateTime
{
    public static DateTime RequireUtc(DateTime v) => v.Kind == DateTimeKind.Utc
        ? v : throw new ArgumentException($"DateTime must be UTC, got {v.Kind}");
}
```

## 3. Logging

```csharp
// Program.cs (app/core/Logging.cs extension method in practice)
builder.Logging.ClearProviders();
if (builder.Environment.IsDevelopment())
    builder.Logging.AddSimpleConsole(o => { o.IncludeScopes = true; o.SingleLine = true; });
else
    builder.Logging.AddJsonConsole(o => { o.IncludeScopes = true; o.UseUtcTimestamp = true; o.TimestampFormat = "O"; });

builder.Services.AddRedaction();   // Microsoft.Extensions.Compliance.Redaction
builder.Logging.EnableRedaction(); // redacts [LoggerMessage] params marked with a data classification

builder.Services.AddDbContext<AppDbContext>(o =>
{
    o.UseSqlServer(connectionString);
    if (builder.Environment.IsDevelopment())
        o.EnableSensitiveDataLogging().EnableDetailedErrors();  // never outside local dev
});
```

```jsonc
// appsettings.json — Production defaults; appsettings.Development.json lowers them
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning",
      "Microsoft.EntityFrameworkCore.Database.Command": "Warning"
    }
  }
}
```

```csharp
// app/Core/Http/Middleware/RequestContextMiddleware.cs — first in the pipeline
public sealed partial class RequestContextMiddleware(RequestDelegate next, ILogger<RequestContextMiddleware> logger)
{
    public const string ErrorReasonKey = "error_reason";   // HttpContext.Items: set by the exception handler, logged here

    [GeneratedRegex("^[A-Za-z0-9._-]{1,64}$")]
    private static partial Regex AllowedRequestId();

    public async Task InvokeAsync(HttpContext context)
    {
        var incoming = context.Request.Headers["X-Request-ID"].ToString();
        var requestId = AllowedRequestId().IsMatch(incoming) ? incoming : Guid.NewGuid().ToString("N");
        context.TraceIdentifier = requestId;
        context.Response.OnStarting(() =>   // not set directly: the exception handler clears the headers before it writes a 500
        {
            context.Response.Headers["X-Request-ID"] = requestId;
            return Task.CompletedTask;
        });

        using var scope = logger.BeginScope(new Dictionary<string, object> { ["request_id"] = requestId });
        var start = Stopwatch.GetTimestamp();
        var status = 500;
        try
        {
            await next(context);
            status = context.Response.StatusCode;
        }
        finally
        {
            // The exception handler replaces the endpoint and keeps the original one on its feature.
            var endpoint = context.Features.Get<IExceptionHandlerFeature>()?.Endpoint ?? context.GetEndpoint();
            var route = (endpoint as RouteEndpoint)?.RoutePattern.RawText ?? "unmatched";
            if (route is not ("/health" or "/ready") || status >= 400)   // a failing probe is worth a line
            {
                var level = status >= 500 ? LogLevel.Error : status >= 400 ? LogLevel.Warning : LogLevel.Information;
                var reason = status >= 400 ? context.Items[ErrorReasonKey] as string : null;
                Log.RequestCompleted(logger, level, context.Request.Method, route, status,
                    Stopwatch.GetElapsedTime(start).TotalMilliseconds, reason);
            }
        }
    }
}

// app.UseMiddleware<RequestContextMiddleware>();  — before UseExceptionHandler, auth, rate limiting.
// UseCors stays where the ASP.NET Core docs put it (after UseRouting, before UseAuthentication); it adds its
// headers in Response.OnStarting, so this middleware, which writes no reply of its own, needn't sit inside it.
```

```csharp
// The middleware's own event; a feature's events are in its own class (`backend-aspnet.md` §3)
public static partial class Log
{
    [LoggerMessage(EventId = 1000, EventName = "http.request.completed",   // no Level: the caller passes it
        Message = "http.request.completed {method} {route} {status} {duration_ms} {reason}")]
    public static partial void RequestCompleted(ILogger logger, LogLevel level, string method, string route, int status,
        double duration_ms, string? reason);
}
```

- Exceptions are logged once, in the exception handler: `logger.LogError(ex, "error.unhandled {error_type}", ex.GetType().Name)`, with the exception as the first argument. The exception to that is a database error, meaning a `System.Data.Common.DbException` anywhere in the `InnerException` chain: SQL Server's message repeats the duplicate value, so log `ex.GetType().Name`, the `SqlState` (or `SqlException.Number`) and `ex.StackTrace` as fields, and don't pass `ex`.
- The exception handler also sets `context.Items[RequestContextMiddleware.ErrorReasonKey]` to the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types. Replies the framework writes itself (401, 403, 404, 429) never reach that handler, so set it where their envelope is rendered (`UseStatusCodePages`, the rate limiter's `OnRejected`).
- If you use the built-in `AddHttpLogging` instead of the middleware's completed event, restrict `LoggingFields` to `RequestMethod | RequestPath | ResponseStatusCode | Duration`. Never headers or bodies.

## 4. Security code

### A02 Misconfiguration

```csharp
// ASP.NET Core
if (app.Environment.IsDevelopment()) { app.MapOpenApi(); }   // dev only
else { app.UseExceptionHandler("/error"); app.UseHsts(); }
app.UseHttpsRedirection();
// First in the pipeline, and in OnStarting: UseExceptionHandler clears headers already set before it writes a 500.
app.Use((context, next) =>
{
    context.Response.OnStarting(() =>
    {
        foreach (var (name, value) in SecurityHeaders) context.Response.Headers[name] = value;   // security-headers-rate-limits.md §4
        return Task.CompletedTask;
    });
    return next(context);
});
```

### A07 JWT validation

```csharp
// ASP.NET Core
o.TokenValidationParameters = new TokenValidationParameters {
    ValidateIssuer = true, ValidIssuer = cfg.Issuer,
    ValidateAudience = true, ValidAudience = cfg.Audience,
    ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30),
    ValidAlgorithms = cfg.Algorithms, // allow-list from config, e.g. [SecurityAlgorithms.RsaSha256]
};
```

### API4 Body limit

```csharp
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_048_576);
```
