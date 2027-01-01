# Backend Stack File: Go (Gin + sqlc)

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
| Middleware order | Registration order = execution order: `r.Use(...)` calls run top to bottom; `SecurityHeaders`, then `cors.New(...)`; use `gin.New()`, never `gin.Default()` (its logger and recovery replace ours) |
| Tests | `tests/<feature_name>/*_test.go` (external test packages using the exported API), `testing` + `httptest` through the real gateway |

```go
// internal/gateway.go — registration order = execution order:
// security headers → CORS → request context → recovery → auth → rate limit → idempotency → route
func NewGateway(deps Deps) *gin.Engine {
    r := gin.New()                               // not gin.Default()
    r.Use(middleware.SecurityHeaders(securityHeaders)) // first, so replies the others write carry them too (§4, A02)
    r.Use(cors.New(deps.CORS))                   // before the rest: gin-contrib/cors sets its headers before they run (API item 18)
    r.Use(middleware.RequestContext(deps.Log))   // request_id + http.request.completed
    r.Use(middleware.Recovery(deps.Log))         // panic → error.unhandled → 500 envelope
    r.Use(middleware.ErrorMapper())              // reads c.Errors once, renders the envelope
    v1 := r.Group("/api/v1")
    v1.Use(middleware.Auth(deps.Tokens), middleware.RateLimit(deps.Limiter))
    orders.Mount(v1, deps.Orders)                // each feature's route.go exposes Mount
    return r
}
```

- **Packages:** a feature is one package (`orders`) holding `route.go`, `model.go`, `repository.go`, `service.go`, `manager.go`; `exceptions/`, `responses/`, `schema/` are sub-packages imported by it — never the other way round (Go forbids the import cycle, which also enforces the layering).
- **Errors, not exceptions:** service and manager *return* domain errors (`return nil, exceptions.OrderNotFound{}`); `route.go` calls `c.Error(err)` and returns. The error-mapper middleware is the single place that does `errors.As(err, &domainErr)` → status + `{error: {code, message}}`, and logs unmapped errors as `error.unhandled` (log or throw, not both — `backend-logging.md` §1). Wrap with `fmt.Errorf("...: %w", err)` so `errors.As` still finds the type.
- **`context.Context` first:** every repository, service and manager method takes `ctx context.Context` as its first parameter and passes it down (`c.Request.Context()` from the route), so cancellation and the request-scoped logger flow through every layer.
- **Reads are detached by construction:** sqlc returns plain structs with no change tracking, so the "detach" rule is automatic. Writes are separate `UPDATE ... WHERE` queries in `query.sql`, never "load, mutate, save".
- **Unit of work:** `core/db.WithTx(ctx, db, func(q *sqlc.Queries) error { ... })` — the repository is constructed per transaction from `q.WithTx(tx)`; repositories never call `BeginTx` themselves.
- **Rows become domain structs in the repository:** `repository.go` maps each sqlc row struct to the `model.go` type: it parses enum strings with `ParseOrderStatus`, applies `.UTC()` to times, and converts nullable fields. sqlc row and params types never appear in `service.go` or `manager.go`. Type overrides go in `sqlc.yaml` (§2).
- **Interfaces belong to the consumer:** `service.go` declares the small repository interface it needs (Interface Segregation); `repository.go` provides the concrete type. Tests pass fakes from `tests/fakes/`.
- **No globals for dependencies:** `core/config`, `core/db` and `core/logging` are created once in `main.go` and passed down; package-level `var db *sql.DB` is a Flag.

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
- The generated types depend on `sql_package`. With `pgx/v5` they're `pgtype.UUID` for uuid and `pgtype.Text` for nullable text, not the types in the table. With `database/sql` they're `sql.Null*` for nullable columns. Set the types in `sqlc.yaml`, never by hand in generated code:

  ```yaml
  # sqlc.yaml (PostgreSQL + pgx/v5)
  gen:
    go:
      sql_package: pgx/v5
      emit_pointers_for_null_types: true   # nullable → *string, *time.Time (pgx and SQLite only)
      overrides:
        - db_type: uuid
          go_type: { import: github.com/google/uuid, type: UUID }
        - db_type: uuid
          nullable: true                     # one override covers nullable OR non-nullable, not both
          go_type: { import: github.com/google/uuid, type: UUID, pointer: true }
        # numeric → shopspring/decimal: same shape, with the pg_catalog-prefixed db_type
  ```

- After any `sqlc.yaml` change, read the generated structs. A `pgtype.*`, `sql.Null*` or `any` field there means an override is missing; don't let it leak into the repository's signature.
- **SQL Server** support in sqlc is Beta: the built-in Go generator on `database/sql`, with `go-mssqldb`. SQL Server *alias* types aren't resolved and come out as `any`. Use the base types in the migrations, and treat a generated `any` as a Flag.
- Enum columns stay `string` in the generated code. The repository parses them into the named type (`ParseOrderStatus(s) (OrderStatus, error)`) when it maps the row (§1).

## 3. Logging

The stdlib `log/slog`, set up once in `internal/core/logging`. The request-scoped logger travels in `context.Context`, so every layer gets it from the `ctx` it already receives. Usage is `logging.FromContext(ctx).Info("event.name", "field", value)` — **event name first, then key/value pairs** (or `slog.Attr`s).

```go
// internal/core/logging/logging.go
package logging

type ctxKey struct{}

var neverLog = map[string]bool{ // security-errors-logging.md §7 never-log list
    "password": true, "otp": true, "token": true, "access_token": true, "refresh_token": true,
    "secret": true, "authorization": true, "cookie": true, "private_key": true,
}

func New(cfg config.Config, w io.Writer) *slog.Logger {
    opts := &slog.HandlerOptions{
        Level: cfg.LogLevel, // slog.Level parsed from LOG_LEVEL
        ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
            switch {
            case a.Key == slog.TimeKey:
                return slog.String("ts", a.Value.Time().UTC().Format(time.RFC3339Nano))
            case a.Key == slog.MessageKey:
                a.Key = "event"
            case a.Key == slog.LevelKey:
                return slog.String("level", strings.ToLower(a.Value.String()))
            case neverLog[strings.ToLower(a.Key)]:
                return slog.String(a.Key, "***")
            }
            return a
        },
    }
    var h slog.Handler = slog.NewJSONHandler(w, opts)
    if cfg.LogFormat == "pretty" {
        h = slog.NewTextHandler(w, opts)
    }
    return slog.New(h).With("service", cfg.Service, "env", cfg.Env, "version", cfg.Version)
}

func WithLogger(ctx context.Context, l *slog.Logger) context.Context {
    return context.WithValue(ctx, ctxKey{}, l)
}

func FromContext(ctx context.Context) *slog.Logger {
    if l, ok := ctx.Value(ctxKey{}).(*slog.Logger); ok {
        return l
    }
    return slog.Default() // main.go calls slog.SetDefault(root) once
}
```

```go
// internal/core/http/middleware/request_context.go — in the gateway chain after SecurityHeaders and cors.New(...)
const ErrorReasonKey = "error_reason" // set by ErrorMapper and Recovery, logged here

var validRequestID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

func RequestContext(root *slog.Logger) gin.HandlerFunc {
    return func(c *gin.Context) {
        id := c.GetHeader("X-Request-ID")
        if !validRequestID.MatchString(id) {
            id = uuid.NewString()
        }
        c.Header("X-Request-ID", id)
        l := root.With("request_id", id)
        c.Request = c.Request.WithContext(logging.WithLogger(c.Request.Context(), l))
        start := time.Now()
        c.Next()
        route, status, level := c.FullPath(), c.Writer.Status(), slog.LevelInfo
        if (route == "/health" || route == "/ready") && status < 400 {
            return // probes excluded unless they fail (backend-logging.md §1, rule 10)
        }
        if route == "" { // otherwise the template, e.g. /api/v1/orders/:id — never the raw URL
            route = "unmatched"
        }
        fields := []any{"method", c.Request.Method, "route", route, "status", status,
            "duration_ms", time.Since(start).Milliseconds()}
        if status >= 400 {
            level = slog.LevelWarn
            fields = append(fields, "reason", c.GetString(ErrorReasonKey))
        }
        if status >= 500 {
            level = slog.LevelError
        }
        l.Log(c.Request.Context(), level, "http.request.completed", fields...)
    }
}
```

```go
// Usage in a feature
log := logging.FromContext(ctx)
log.Info("order.payment.captured", "order_id", order.PublicID, "outcome", "captured")
log.Warn("payments.call.retry", "provider", "stripe", "attempt", attempt, "status", status, "duration_ms", ms)
```

- **Don't:** `log.Info(fmt.Sprintf("captured %s", id))`, `fmt.Println`, or the stdlib `log` package. `go vet`'s `slog` analyzer catches mismatched key/value pairs — keep it on.
- Errors are logged once, in the error-mapper/recovery middleware: `log.Error("error.unhandled", "error_type", fmt.Sprintf("%T", err), "err", err)`. Domain errors that map to 4xx are not logged as errors. For a driver error, found with `errors.As`, log `pgconn.PgError.Code` or `mssql.Error.Number` instead of `err`: SQL Server's message repeats the duplicate value, and PostgreSQL's can quote a value it couldn't parse.
- The error mapper and Recovery also call `c.Set(middleware.ErrorReasonKey, reason)` with the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types. `r.NoRoute` reports its 404 through `c.Error` like any other, so it gets one too.
- Use `gin.New()` (not `gin.Default()`) so Gin's own text logger never writes request lines; set `gin.SetMode(gin.ReleaseMode)` outside local.
- sqlc/`database/sql` have no SQL logger by default; if you add one for local debugging, it's DEBUG only and never logs argument values outside local.

### 3.1 Testing logs

```go
var buf bytes.Buffer
ctx := logging.WithLogger(context.Background(), logging.New(testConfig, &buf))
if err := svc.Capture(ctx, orderID); err != nil { t.Fatal(err) }
if !strings.Contains(buf.String(), `"event":"order.payment.captured"`) { t.Errorf("missing event: %s", buf.String()) }
logging.FromContext(ctx).Warn("authn.login.failure", "password", "hunter2")
if strings.Contains(buf.String(), "hunter2") { t.Error("password not scrubbed") }
```

## 4. Security code

The rules for each ID are in `security-web-api.md`, and the Flags in `backend-flags.md` §4.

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

### A01 SSRF

```go
// Go — same checks before the call, and a client that never follows redirects
client := &http.Client{Timeout: 10 * time.Second,
    CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
```

### A02 Misconfiguration

```go
// Gin — release mode and no debug routes outside local
if cfg.Env != "local" { gin.SetMode(gin.ReleaseMode) }
r := gin.New()                                        // not gin.Default(): its Logger/Recovery aren't the house ones
r.Use(middleware.SecurityHeaders(securityHeaders))    // first; values in security-headers-rate-limits.md §4
if cfg.Env == "local" {
    pprof.Register(r)                                 // gin-contrib/pprof, local only
    r.GET("/docs/*any", ginSwagger.WrapHandler(swaggerFiles.Handler))
}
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

### A07 JWT validation

```go
// Go — golang-jwt/jwt/v5 in middleware.Auth; keyFunc picks the JWKS key by kid
var claims jwt.RegisteredClaims
token, err := jwt.ParseWithClaims(raw, &claims, keyFunc,
    jwt.WithValidMethods(cfg.JWTAlgorithms), // allow-list from config, e.g. []string{"RS256"}
    jwt.WithIssuer(cfg.JWTIssuer),
    jwt.WithAudience(cfg.JWTAudience),
    jwt.WithExpirationRequired(),
    jwt.WithLeeway(30*time.Second),
)
if err != nil || !token.Valid { c.Error(exceptions.Unauthenticated{}); c.Abort(); return }
```

### A08 Webhooks

```go
func (h *Handler) receive(c *gin.Context) {
    body, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20)) // raw bytes, bounded
    if err != nil { c.Error(exceptions.WebhookRejected{Reason: "body"}); return }
    tsHeader := c.GetHeader("X-Timestamp")
    ts, err := strconv.ParseInt(tsHeader, 10, 64)
    if age := time.Since(time.Unix(ts, 0)); err != nil || age > 5*time.Minute || age < -5*time.Minute {
        c.Error(exceptions.WebhookRejected{Reason: "stale"}); return
    }
    mac := hmac.New(sha256.New, h.secret)
    mac.Write([]byte(tsHeader + "."))
    mac.Write(body)
    if !hmac.Equal([]byte(hex.EncodeToString(mac.Sum(nil))), []byte(c.GetHeader("X-Signature"))) {
        c.Error(exceptions.WebhookRejected{Reason: "signature"}); return
    }
    var ev schema.WebhookEvent
    if err := json.Unmarshal(body, &ev); err != nil { c.Error(exceptions.WebhookRejected{Reason: "payload"}); return }
    if fresh, err := h.deliveries.MarkSeen(c.Request.Context(), ev.DeliveryID); err != nil || !fresh {
        if err != nil { c.Error(err); return }
        c.Status(http.StatusOK); return // replay — acknowledge, don't reprocess
    }
    // ... act on ev
}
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

### API4 Bounded collections and bodies

```go
type ListQuery struct {
    Limit  int    `form:"limit,default=20" binding:"min=1,max=100"`
    Cursor string `form:"cursor"`
}
// gateway.go — body limit for every route
r.Use(func(c *gin.Context) { c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20); c.Next() })
```

---

## Flags

- sqlc: `pgtype.*`, `sql.Null*` or `any` in a repository signature.
- Go/sqlc: generated code edited by hand or out of date with the migrations (`sqlc diff` fails); SQL built with `fmt.Sprintf` instead of parameters
