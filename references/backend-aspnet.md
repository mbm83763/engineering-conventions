# Backend Stack File: ASP.NET Core + EF Core (.NET)

Only what is specific to this stack: names, database types, logging and
security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

What a service sets up once is in `backend-aspnet-setup.md`: the middleware order, the UTC converter,
the logger and its middleware, JWT checks and the body limit. For a review, the Flags are in
`backend-flags.md` §6.

## Table of contents
1. [Structure](#1-structure)
2. [Database types](#2-database-types)
3. [Logging](#3-logging)
4. [Security code](#4-security-code)

---

## 1. Structure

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
| Tests | `tests/<App>.Tests/<Feature>/*Tests.cs`, xUnit |

## 2. Database types

The EF Core side of the type table in `backend-database.md` §3:

| Kind | EF Core |
|---|---|
| Timestamp (always UTC) | `DateTime` + the UTC converter / `DateTimeOffset` |
| Text | `string` + `HasMaxLength` |
| Money / exact amounts | `decimal` + `HasPrecision(19, 4)` |
| Boolean | `bool` |
| Enum / status | `string` via `HasConversion<string>()` |
| UUID | `Guid` |
| JSON | owned type / JSON column |

**EF Core.** `DateTime` values read from `DATETIME2` come back with
`Kind = Unspecified`, so the API serializes them without a `Z`. One
converter, registered once in the `DbContext`, covers every `DateTime`
(code: `backend-aspnet-setup.md` §2). Values written must already be UTC.

`DateTimeOffset` needs none of this. `HasConversion<string>()` stores the
enum member name (`Paid`), which is fine as long as members are never
renamed: a rename is a data migration.

## 3. Logging

Built-in `Microsoft.Extensions.Logging` with the JSON console formatter (or the OpenTelemetry exporter), set up once (code: `backend-aspnet-setup.md` §3). Inject `ILogger<T>`, and use **message templates** or source-generated `[LoggerMessage]` methods. Template placeholders are **snake_case** so field names match the other stacks (suppress CA1727 in `.editorconfig`).

```csharp
// Event definitions — one static partial class per feature (e.g. Features/Orders/OrderLog.cs)
public static partial class OrderLog
{
    [LoggerMessage(EventId = 2001, EventName = "order.payment.captured", Level = LogLevel.Information,
        Message = "order.payment.captured {order_id} {outcome}")]
    public static partial void PaymentCaptured(ILogger logger, Guid order_id, string outcome);
}
```

- Scopes are ambient (async-local) and shared across every `ILogger` from the same factory, so `request_id` appears on all lines in the request.
- **Don't:** `logger.LogInformation($"Captured {order.Id}")` (interpolation loses the structure — CA2254), or `logger.LogError(ex.Message)`.
- Exceptions are logged once, in the exception handler. A feature throws them and doesn't log them.

### 3.1 Testing logs

```csharp
var logger = new FakeLogger<OrderService>();   // Microsoft.Extensions.Diagnostics.Testing
await new OrderService(repo, logger).CaptureAsync(orderId);
var record = logger.Collector.GetSnapshot().Single(r => r.Id.Name == "order.payment.captured");
Assert.Contains(record.StructuredState!, kv => kv.Key == "order_id" && kv.Value == orderId.ToString());
```

## 4. Security code

The rules for each ID are in `security-web-api.md`. A02, A07 and the body limit of API4 are in
`backend-aspnet-setup.md` §4.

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

### A05 SQL injection

```csharp
// EF Core
// unsafe
ctx.Orders.FromSqlRaw($"SELECT * FROM Orders WHERE Ref = '{reference}'");
// safe — LINQ, or FromSql with an interpolated FormattableString (becomes parameters)
ctx.Orders.Where(o => o.Ref == reference);
ctx.Orders.FromSql($"SELECT * FROM Orders WHERE Ref = {reference}");
```

### API3 Mass assignment

```csharp
// EF Core — bind to a request DTO, never the entity. System.Text.Json ignores unknown
// members by default, so disallow them explicitly (per type, or globally in JsonSerializerOptions)
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OrderUpdateRequest(AddressDto? ShippingAddress, [MaxLength(500)] string? Notes);
// unsafe: ctx.Update(requestBodyAsOrderEntity);
```
