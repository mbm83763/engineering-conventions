# Backend Stack File: ASP.NET Core + EF Core (.NET)

Only what is specific to this stack: names, gateway, database types, logging setup
and security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

## Table of contents
1. [Structure and gateway](#1-structure-and-gateway)
2. [Database types](#2-database-types)
3. [Logging](#3-logging)
4. [Security code](#4-security-code)
- [Flags](#flags)

---

## 1. Structure and gateway

| Concern | ASP.NET Core + EF Core (.NET) |
|---|---|
| File extension | `.cs` |
| Root folders | project root |
| `model` file | EF Core entity class + `DbSet<T>` on `DbContext` |
| `schema/` | FluentValidation / Data Annotations |
| `repository` file | EF Core `DbContext` LINQ queries |
| Migrations | EF Core Migrations (`dotnet ef migrations`) |
| Dependency injection | built-in ASP.NET Core DI container |
| Exceptions | Classes extending a base exception |
| `manager` naming convention | `Manager.cs` |
| `repository.proxy` naming | `RepositoryProxy.cs` (or `Cached<Name>Repository.cs`) |
| `state-machine` naming | `StateMachine.cs` |
| Middleware order | Registration order = execution order: `app.Use...` calls run top to bottom; `UseCors` where the ASP.NET Core docs put it (after `UseRouting`, before `UseAuthentication`) |
| Tests | `tests/<App>.Tests/<Feature>/*Tests.cs`, xUnit |

## 2. Database types

The EF Core side of the type table in `backend-database.md` §3:

| Kind | EF Core |
|---|---|
| Timestamp (always UTC) | `DateTime` + the UTC converter (below) / `DateTimeOffset` |
| Text | `string` + `HasMaxLength` |
| Money / exact amounts | `decimal` + `HasPrecision(19, 4)` |
| Boolean | `bool` |
| Enum / status | `string` via `HasConversion<string>()` |
| UUID | `Guid` |
| JSON | owned type / JSON column |

**EF Core.** `DateTime` values read from `DATETIME2` come back with
`Kind = Unspecified`, so the API serializes them without a `Z`. Register
the converter once, for every `DateTime`:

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

`DateTimeOffset` needs none of this. `HasConversion<string>()` stores the
enum member name (`Paid`), which is fine as long as members are never
renamed: a rename is a data migration.

## 3. Logging

Built-in `Microsoft.Extensions.Logging` with the JSON console formatter (or the OpenTelemetry exporter). Inject `ILogger<T>`, and use **message templates** or source-generated `[LoggerMessage]` methods. Template placeholders are **snake_case** so field names match the other stacks (suppress CA1727 in `.editorconfig`).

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
// Event definitions — one static partial class per feature (e.g. Features/Orders/OrderLog.cs)
public static partial class Log
{
    [LoggerMessage(EventId = 1000, EventName = "http.request.completed",   // no Level: the caller passes it
        Message = "http.request.completed {method} {route} {status} {duration_ms} {reason}")]
    public static partial void RequestCompleted(ILogger logger, LogLevel level, string method, string route, int status,
        double duration_ms, string? reason);
}

public static partial class OrderLog
{
    [LoggerMessage(EventId = 2001, EventName = "order.payment.captured", Level = LogLevel.Information,
        Message = "order.payment.captured {order_id} {outcome}")]
    public static partial void PaymentCaptured(ILogger logger, Guid order_id, string outcome);
}
```

- Scopes are ambient (async-local) and shared across every `ILogger` from the same factory, so `request_id` appears on all lines in the request.
- **Don't:** `logger.LogInformation($"Captured {order.Id}")` (interpolation loses the structure — CA2254), or `logger.LogError(ex.Message)`.
- Exceptions are logged once, in the exception handler: `logger.LogError(ex, "error.unhandled {error_type}", ex.GetType().Name)`, with the exception as the first argument. The exception to that is a database error, meaning a `System.Data.Common.DbException` anywhere in the `InnerException` chain: SQL Server's message repeats the duplicate value, so log `ex.GetType().Name`, the `SqlState` (or `SqlException.Number`) and `ex.StackTrace` as fields, and don't pass `ex`.
- The exception handler also sets `context.Items[RequestContextMiddleware.ErrorReasonKey]` to the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types. Replies the framework writes itself (401, 403, 404, 429) never reach that handler, so set it where their envelope is rendered (`UseStatusCodePages`, the rate limiter's `OnRejected`).
- If you use the built-in `AddHttpLogging` instead of the middleware's completed event, restrict `LoggingFields` to `RequestMethod | RequestPath | ResponseStatusCode | Duration`. Never headers or bodies.

### 3.1 Testing logs

```csharp
var logger = new FakeLogger<OrderService>();   // Microsoft.Extensions.Diagnostics.Testing
await new OrderService(repo, logger).CaptureAsync(orderId);
var record = logger.Collector.GetSnapshot().Single(r => r.Id.Name == "order.payment.captured");
Assert.Contains(record.StructuredState!, kv => kv.Key == "order_id" && kv.Value == orderId.ToString());
```

## 4. Security code

The rules for each ID are in `security-web-api.md`, and the Flags in `backend-flags.md` §4.

### A01 Broken access control

```csharp
// Program.cs — deny by default; endpoints opt out with [AllowAnonymous]
builder.Services.AddAuthorization(o =>
    o.FallbackPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());

// AppDbContext — tenant/owner scoping that no query can forget
public class AppDbContext(DbContextOptions<AppDbContext> options, ICurrentUser user) : DbContext(options)
{
    private readonly Guid _ownerId = user.Id;
    protected override void OnModelCreating(ModelBuilder b) =>
        b.Entity<Order>().HasQueryFilter(o => o.OwnerId == _ownerId);
}
// IgnoreQueryFilters() only in admin repositories, with a comment saying why
```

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

### A05 SQL injection

```csharp
// EF Core
// unsafe
ctx.Orders.FromSqlRaw($"SELECT * FROM Orders WHERE Ref = '{reference}'");
// safe — LINQ, or FromSql with an interpolated FormattableString (becomes parameters)
ctx.Orders.Where(o => o.Ref == reference);
ctx.Orders.FromSql($"SELECT * FROM Orders WHERE Ref = {reference}");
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

### API3 Mass assignment

```csharp
// EF Core — bind to a request DTO, never the entity. System.Text.Json ignores unknown
// members by default, so disallow them explicitly (per type, or globally in JsonSerializerOptions)
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OrderUpdateRequest(AddressDto? ShippingAddress, [MaxLength(500)] string? Notes);
// unsafe: ctx.Update(requestBodyAsOrderEntity);
```

### API4 Bounded collections and bodies

```csharp
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_048_576);
```

---

## Flags

- EF Core: `DateTime` with no UTC converter.
- ASP.NET Core `X-Request-ID` set directly on the response instead of in `Response.OnStarting` (missing from every 500)
