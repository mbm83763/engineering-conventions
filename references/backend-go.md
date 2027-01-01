# Backend Stack File: Go (Gin + sqlc)

Only what is specific to this stack: names, database types, logging and
security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

What a service sets up once is in `backend-go-setup.md`: the gateway and its middleware, `sqlc.yaml`,
the logger, JWT checks and the body limit. So is the code for outbound calls and webhooks. For a review,
the Flags are in `backend-flags.md` §5.

## Table of contents
1. [Structure](#1-structure)
2. [Database types](#2-database-types)
3. [Logging](#3-logging)
4. [Security code](#4-security-code)

---

## 1. Structure

| Concern | Go (Gin + sqlc) |
|---|---|
| File extension | `.go` (`snake_case.go` files; sub-folders are their own packages) |
| Root folders | `internal/` replaces `app/` (`internal/api/v1/<feature>/`, `internal/core/`, `internal/gateway.go`); entry point `cmd/server/main.go` |
| `model` file | Domain structs in `model.go`; the SQL schema lives in migrations and **sqlc** generates typed queries from it (see Go notes) |
| `schema/` | Request structs with `binding:` tags (`go-playground/validator`), `DisallowUnknownFields` on the JSON decoder |
| `repository` file | An interface + an implementation wrapping sqlc's `Queries`; takes a `DBTX` (db or tx) so a unit of work can pass a transaction |
| Migrations | goose (`db/migrations/*.sql`, `-- +goose Up/Down`) — the SQL is the source of truth (see Go notes) |
| Dependency injection | Manual constructor injection (`NewService(repo Repository) *Service`), wired once in `cmd/server/main.go`; no DI framework |
| Exceptions | Error types implementing `core.DomainError` (`StatusCode() int`, `Code() string`); returned, never `panic`ked; mapped with `errors.As` |
| `manager` naming convention | `manager.go` (guard methods `AssertX`) |
| `repository.proxy` naming | `repository_proxy.go` |
| `state-machine` naming | `state_machine.go` |
| Tests | `tests/<feature_name>/*_test.go` (external test packages using the exported API), `testing` + `httptest` through the real gateway |

- **Packages:** a feature is one package (`orders`) holding `route.go`, `model.go`, `repository.go`, `service.go`, `manager.go`; `exceptions/`, `responses/`, `schema/` are sub-packages imported by it — never the other way round (Go forbids the import cycle, which also enforces the layering).
- **Errors, not exceptions:** service and manager *return* domain errors (`return nil, exceptions.OrderNotFound{}`); `route.go` calls `c.Error(err)` and returns. The error-mapper middleware turns it into the envelope and logs what it can't map, so a feature never logs an error it returns (`backend-logging.md` §1). Wrap with `fmt.Errorf("...: %w", err)` so `errors.As` still finds the type.
- **`context.Context` first:** every repository, service and manager method takes `ctx context.Context` as its first parameter and passes it down (`c.Request.Context()` from the route), so cancellation and the request-scoped logger flow through every layer.
- **Reads are detached by construction:** sqlc returns plain structs with no change tracking, so the "detach" rule is automatic. Writes are separate `UPDATE ... WHERE` queries in `query.sql`, never "load, mutate, save".
- **Unit of work:** `core/db.WithTx(ctx, db, func(q *sqlc.Queries) error { ... })` — the repository is constructed per transaction from `q.WithTx(tx)`; repositories never call `BeginTx` themselves.
- **Rows become domain structs in the repository:** `repository.go` maps each sqlc row struct to the `model.go` type: it parses enum strings with `ParseOrderStatus`, applies `.UTC()` to times, and converts nullable fields. sqlc row and params types never appear in `service.go` or `manager.go`. Type overrides go in `sqlc.yaml` (`backend-go-setup.md` §2).
- **Interfaces belong to the consumer:** `service.go` declares the small repository interface it needs (Interface Segregation); `repository.go` provides the concrete type. Tests pass fakes from `tests/fakes/`.
- **No globals for dependencies:** `core/config`, `core/db` and `core/logging` are created once in `main.go` and passed down, never held in a package-level `var db *sql.DB`.

## 2. Database types

The sqlc side of the type table in `backend-database.md` §3:

| Kind | Go (sqlc) |
|---|---|
| Timestamp (always UTC) | `time.Time` (always `.UTC()`) |
| Text | `string` |
| Money / exact amounts | `int64` minor units, or `shopspring/decimal` via a `sqlc.yaml` override |
| Boolean | `bool` |
| Enum / status | named string type + consts (`type Status string`), parsed in the repository |
| UUID | `uuid.UUID` (`google/uuid`, `uuid.NewV7()`); with pgx/v5 only via a `sqlc.yaml` override |
| JSON | `json.RawMessage` |

**sqlc (Go).**
- The types in the table come from the overrides in `sqlc.yaml` (`backend-go-setup.md` §2), never from editing generated code. After adding a query, read the generated structs. A `pgtype.*`, `sql.Null*` or `any` field there means an override is missing; don't let it leak into the repository's signature.
- **SQL Server:** use the base types in the migrations. sqlc doesn't resolve *alias* types, and they come out as `any`.
- Enum columns stay `string` in the generated code. The repository parses them into the named type (`ParseOrderStatus(s) (OrderStatus, error)`) when it maps the row (§1).

## 3. Logging

The stdlib `log/slog`, set up once in `internal/core/logging` (code: `backend-go-setup.md` §3). The request-scoped logger travels in `context.Context`, so every layer gets it from the `ctx` it already receives. Usage is `logging.FromContext(ctx).Info("event.name", "field", value)` — **event name first, then key/value pairs** (or `slog.Attr`s).

```go
// Usage in a feature
log := logging.FromContext(ctx)
log.Info("order.payment.captured", "order_id", order.PublicID, "outcome", "captured")
log.Warn("payments.call.retry", "provider", "stripe", "attempt", attempt, "status", status, "duration_ms", ms)
```

- **Don't:** `log.Info(fmt.Sprintf("captured %s", id))`, `fmt.Println`, or the stdlib `log` package. `go vet`'s `slog` analyzer catches mismatched key/value pairs — keep it on.
- Errors are logged once, by the error-mapper and recovery middleware. A feature returns them and doesn't log them.

### 3.1 Testing logs

```go
var buf bytes.Buffer
ctx := logging.WithLogger(context.Background(), logging.New(testConfig, &buf))
if err := svc.Capture(ctx, orderID); err != nil { t.Fatal(err) }
if !strings.Contains(buf.String(), `"event":"order.payment.captured"`) { t.Errorf("missing event: %s", buf.String()) }
```

## 4. Security code

The rules for each ID are in `security-web-api.md`. A02, A07, the body limit of API4, and the code for
`security-integrations.md` (A01 SSRF and A08 webhooks) are in `backend-go-setup.md` §4.

### A01 Broken access control

```go
// query.sql — the owner scope is part of the query, not a check after it
-- name: GetOwnedOrder :one
SELECT * FROM customer_order WHERE public_id = $1 AND owner_id = $2;

// route.go — identity comes from middleware.Auth, never from the path, query or body
orders.GET("/:id", middleware.RequireScope("orders:read"), func(c *gin.Context) {
    id, err := uuid.Parse(c.Param("id"))
    if err != nil { c.Error(exceptions.OrderNotFound{}); return }
    order, err := h.manager.Get(c.Request.Context(), id, identity.From(c))
    if err != nil { c.Error(err); return }               // the error mapper renders the envelope
    c.JSON(http.StatusOK, envelope.Of(responses.FromOrder(order)))
})

// repository.go — no row is a nil order, not an error
row, err := r.q.GetOwnedOrder(ctx, sqlc.GetOwnedOrderParams{PublicID: id, OwnerID: ownerID})
if errors.Is(err, pgx.ErrNoRows) { return nil, nil } // sql.ErrNoRows with database/sql
if err != nil { return nil, fmt.Errorf("get owned order: %w", err) }
return toOrder(row)

// manager.go — "not yours" and "doesn't exist" are the same error
order, err := m.service.Get(ctx, id, caller.ID)     // service.Get returns the repository's GetOwned
if err != nil { return nil, err }
if order == nil { return nil, exceptions.OrderNotFound{} }
return order, nil
```

### A05 SQL injection

```go
// Go — sqlc turns query.sql into parameterized calls
// unsafe
db.QueryContext(ctx, fmt.Sprintf("SELECT * FROM card WHERE customer_id = '%s'", customerID))
// safe
q.ListCardsByCustomer(ctx, customerID)  // -- name: ListCardsByCustomer :many ... WHERE customer_id = $1
db.QueryContext(ctx, "SELECT * FROM card WHERE customer_id = $1", customerID)
// dynamic sort — sqlc can't splice identifiers: one query per allowed sort, chosen by a schema/ enum
```

### A05 Shell

```go
// unsafe: exec.Command("sh", "-c", "git log "+ref)
cmd := exec.CommandContext(ctx, "git", "log", "--end-of-options", ref, "--")  // argument list, no shell; ctx carries the timeout
```

### API3 Mass assignment

```go
// Gin — one request struct per operation; ShouldBindJSON ignores unknown fields unless this is set once in main.go
binding.EnableDecoderDisallowUnknownFields = true
type OrderUpdate struct {
    ShippingAddress *Address `json:"shipping_address"`
    Notes           *string  `json:"notes" binding:"omitempty,max=500"`
    // no Status, OwnerID, Total: they change only through their own flows
}
```

### API4 Bounded collections

```go
type ListQuery struct {
    Limit  int    `form:"limit,default=20" binding:"min=1,max=100"`
    Cursor string `form:"cursor"`
}
```
