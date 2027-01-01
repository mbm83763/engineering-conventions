// A small app on the documented middleware. run.mjs reads what it prints.
using System.Text.Json;

if (args is ["body-limit"]) return await BodyLimitTest.RunAsync();

var builder = WebApplication.CreateBuilder();
builder.WebHost.UseUrls("http://127.0.0.1:0");
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(o => o.IncludeScopes = true);
builder.Logging.AddFilter("Microsoft", LogLevel.None);
var app = builder.Build();

app.UseMiddleware<RequestContextMiddleware>();
app.UseEnvelope();
app.UseRouting();
app.Use((context, next) => context.Request.Headers.ContainsKey("X-Anonymous")
    ? throw new AppException(401, "unauthenticated")
    : next(context));
app.MapGet("/health", () => "ok");
app.MapGet("/ready", (HttpContext context) => context.Request.Headers.ContainsKey("X-Unready")
    ? throw new AppException(503, "not_ready")
    : "ok");
app.MapGroup("/api/v1/orders").MapGet("/{id}", (string id) => id switch
{
    "2" => throw new AppException(404, "order_not_found"),
    "3" => throw new AppException(422, "validation_failed", reason: "query.qty: invalid_type"),
    "9" => throw new InvalidOperationException("private detail"),
    _ => Results.Ok(),
});

await app.StartAsync();
using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
foreach (var (name, path) in new[]
{
    ("case-ok", "/api/v1/orders/1"), ("case-anonymous", "/api/v1/orders/1"), ("case-missing", "/api/v1/orders/2"),
    ("case-invalid", "/api/v1/orders/3?qty=submitted-value"), ("case-crash", "/api/v1/orders/9"),
    ("case-unmatched", "/nope"), ("case-health", "/health"), ("case-ready", "/ready"),
    ("case-unready", "/ready"),
})
{
    using var request = new HttpRequestMessage(HttpMethod.Get, path);
    request.Headers.Add("X-Request-ID", name);
    if (name == "case-anonymous") request.Headers.Add("X-Anonymous", "1");
    if (name == "case-unready") request.Headers.Add("X-Unready", "1");
    using var response = await http.SendAsync(request);
    var echoed = response.Headers.TryGetValues("X-Request-ID", out var values) ? values.Single() : null;
    Console.WriteLine(JsonSerializer.Serialize(new { reply = name, status = (int)response.StatusCode, request_id = echoed }));
}
await app.StopAsync();
await app.DisposeAsync(); // flushes the console logger
return 0;

internal static class Envelope
{
    public static void UseEnvelope(this WebApplication app)
    {
        app.UseExceptionHandler(e => e.Run(context => context.Features.Get<IExceptionHandlerFeature>()?.Error is AppException known
            ? Render(context, known.Status, known.Code, known.Reason)
            : Render(context, 500, "internal_error")));
        app.UseStatusCodePages(s => Render(s.HttpContext, s.HttpContext.Response.StatusCode, "not_found"));
    }

    private static Task Render(HttpContext context, int status, string code, string? reason = null)
    {
        context.Response.StatusCode = status;
        context.Items[RequestContextMiddleware.ErrorReasonKey] = reason ?? code;
        return context.Response.WriteAsJsonAsync(new { error = new { code } });
    }
}

public class AppException(int status, string code, string message = "Request failed.", string? reason = null) : Exception(message)
{
    public int Status => status;
    public string Code => code;
    public string? Reason => reason;
}
