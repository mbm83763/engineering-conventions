// Sends bodies around the documented limit to every kind of route. Each must answer 413 in the envelope.
using Microsoft.AspNetCore.Mvc;

internal static class BodyLimitTest
{
    private const int Limit = 1_000;
    private const int Larger = 4_000;

    public static async Task<int> RunAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = Limit);
        builder.Logging.ClearProviders();
        builder.Services.AddControllers();
        builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins("https://app.example")));
        await using var app = builder.Build();
        var routeRan = false;
        app.UseEnvelope();
        app.UseRouting();
        app.UseCors();
        app.UseMiddleware<BodyLimitMiddleware>();
        app.MapPost("/json", (Note note) => Results.NoContent());
        app.MapPost("/raw", async (HttpRequest request) => { await request.Body.CopyToAsync(Stream.Null); return Results.NoContent(); });
        app.MapPost("/unread", () => { routeRan = true; return Results.NoContent(); });
        app.MapPost("/form", (IFormFile file) => Results.NoContent()).DisableAntiforgery();
        app.MapPost("/form-larger", (IFormFile file) => Results.NoContent()).DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(Larger));
        app.MapControllers();
        await app.StartAsync();

        using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
        var failed = 0;
        async Task Case(string name, string path, int size, bool chunked, int want)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = path.Contains("form") ? Form(size) : Json(size) };
            request.Headers.TransferEncodingChunked = chunked;
            request.Headers.Add("Origin", "https://app.example");
            routeRan = false;
            using var response = await http.SendAsync(request);
            var body = await response.Content.ReadAsStringAsync();
            var ok = (int)response.StatusCode == want;
            if (want == 413)
                ok &= body == """{"error":{"code":"payload_too_large"}}""" && !routeRan && response.Headers.Contains("Access-Control-Allow-Origin")
                    && response.Headers.ConnectionClose == true;   // else the client reuses the connection, and its next request fails
            if (!ok) failed++;
            Console.WriteLine($"{(ok ? "ok  " : "FAIL")} {name}, {path}{(ok ? "" : $": got {(int)response.StatusCode} {body}, route ran: {routeRan}")}");
        }

        foreach (var path in new[] { "/json", "/raw", "/mvc/json", "/mvc/api-json" })
        {
            await Case("at the limit", path, Limit, chunked: false, 204);
            await Case("just under the limit, chunked", path, Limit - 50, chunked: true, 204);   // Kestrel counts the chunk framing too
            await Case("over the limit", path, Limit + 1, chunked: false, 413);
            await Case("over the limit, chunked", path, Limit + 1, chunked: true, 413);
        }
        await Case("refused before the route runs", "/unread", Limit + 1, chunked: false, 413);
        await Case("small but invalid", "/mvc/api-json", 5, chunked: false, 400);
        foreach (var path in new[] { "/form", "/mvc/form" })
        {
            await Case("over the limit", path, Limit, chunked: false, 413);   // the multipart lines around the file make it larger
            await Case("over the limit, chunked", path, Limit, chunked: true, 413);
            await Case("a route's larger limit", path + "-larger", Limit * 2, chunked: false, 204);
            await Case("a route's larger limit, chunked", path + "-larger", Limit * 2, chunked: true, 204);
            await Case("over the larger limit", path + "-larger", Larger, chunked: false, 413);
            await Case("over the larger limit, chunked", path + "-larger", Larger, chunked: true, 413);
        }
        await app.StopAsync();
        return failed == 0 ? 0 : 1;
    }

    private static StringContent Json(int size)
    {
        const string start = "{\"text\":\"", end = "\"}";
        var text = size < start.Length + end.Length ? new string('x', size) : start + new string('a', size - start.Length - end.Length) + end;
        return new StringContent(text, null, "application/json");
    }

    private static MultipartFormDataContent Form(int size) => new() { { new ByteArrayContent(new byte[size]), "file", "a.bin" } };
}

public sealed record Note(string Text);

public sealed class PlainController : Controller
{
    private IActionResult Reply() => ModelState.IsValid ? NoContent() : UnprocessableEntity();

    [HttpPost("/mvc/json")]
    public IActionResult Json([FromBody] Note note) => Reply();

    [HttpPost("/mvc/form")]
    public IActionResult Form(IFormFile file) => Reply();

    [HttpPost("/mvc/form-larger"), RequestSizeLimit(4_000)]
    public IActionResult LargerForm(IFormFile file) => Reply();
}

[ApiController]
public sealed class NoteController : ControllerBase
{
    [HttpPost("/mvc/api-json")]
    public IActionResult Post(Note note) => NoContent();
}
