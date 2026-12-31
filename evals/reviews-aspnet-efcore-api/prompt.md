---
tags: [engineering-conventions, backend, dotnet, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Review this ASP.NET Core + EF Core API before I merge it. It runs on SQL Server, and `customer_order` will reach tens of millions of rows:

```csharp
// Data/CustomerOrder.cs
public sealed class CustomerOrder
{
    public Guid Id { get; set; } = Guid.CreateVersion7();   // time-ordered, so inserts stay at the end of the index
    public Guid OwnerId { get; set; }
    public string Status { get; set; } = "pending";
    public decimal Total { get; set; }
    public string? Notes { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

// Data/AppDbContext.cs
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<CustomerOrder> Orders => Set<CustomerOrder>();
    // columns are snake_case (owner_id, created_at_utc): UseSnakeCaseNamingConvention() in Program.cs
    protected override void OnModelCreating(ModelBuilder b) =>
        b.Entity<CustomerOrder>(e => { e.ToTable("customer_order"); e.HasKey(o => o.Id); e.Property(o => o.Total).HasPrecision(19, 4); });
}

// Middleware/RequestContextMiddleware.cs: registered first, before UseExceptionHandler
public sealed class RequestContextMiddleware(RequestDelegate next, ILogger<RequestContextMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        var requestId = Guid.NewGuid().ToString("N");
        context.Response.Headers["X-Request-ID"] = requestId;   // support asks users for this when something fails
        await next(context);
        logger.LogInformation($"{context.Request.Method} {context.Request.Path}{context.Request.QueryString} {context.Response.StatusCode}");
    }
}

// Orders/OrderEndpoints.cs
var orders = app.MapGroup("/api/v1/orders").RequireAuthorization();

orders.MapGet("/", async (AppDbContext db, ICurrentUser user, string? q, int limit = 20) =>
    await db.Orders
        .FromSqlRaw($"SELECT * FROM customer_order WHERE owner_id = '{user.Id}' AND notes LIKE '%{q}%'")
        .OrderByDescending(o => o.CreatedAtUtc)
        .Take(limit)
        .ToListAsync());

orders.MapGet("/pending", async (AppDbContext db, ICurrentUser user) =>
    await db.Orders
        .FromSql($"SELECT * FROM customer_order WHERE owner_id = {user.Id} AND status = 'pending'")
        .AsNoTracking()
        .OrderBy(o => o.CreatedAtUtc)
        .Take(100)
        .ToListAsync());

orders.MapGet("/{id:guid}", async (AppDbContext db, Guid id) =>
    await db.Orders.FindAsync(id) is { } order ? Results.Ok(order) : Results.NotFound());

orders.MapPut("/{id:guid}", async (AppDbContext db, Guid id, CustomerOrder body) =>
{
    body.Id = id;
    db.Orders.Update(body);
    await db.SaveChangesAsync();
    return Results.Ok(body);
});
```

Don't change any project files: write your complete review to `answer.md` in the current directory, as a numbered list of findings with the fix for each. Then give the same review as your final message.
