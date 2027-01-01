# Go Setup: Gateway, sqlc, Logging & Security Middleware

What a Go service sets up once. Load it for a new service, or to change one of these parts, with
`backend-setup.md`, which has the rules. §4 also has the code for outbound calls and webhooks, whose
rules are in `security-integrations.md`. An ordinary endpoint needs only `backend-go.md`.

## Table of contents
- [1. Gateway](#1-gateway)
- [2. sqlc](#2-sqlc)
- [3. Logging](#3-logging)
- [4. Security code](#4-security-code)

---

## 1. Gateway

**Registration order is execution order:** `r.Use(...)` calls run top to bottom; `SecurityHeaders`, then `cors.New(...)`; use `gin.New()`, never `gin.Default()` (its logger and recovery replace ours).

```go
// internal/gateway.go — registration order = execution order:
// security headers → CORS → request context → recovery → error mapper → body limit → auth → rate limit → idempotency → route
func NewGateway(deps Deps) *gin.Engine {
    r := gin.New()                               // not gin.Default()
    r.Use(middleware.SecurityHeaders(securityHeaders)) // first, so replies the others write carry them too (§4, A02)
    r.Use(cors.New(deps.CORS))                   // before the rest: gin-contrib/cors sets its headers before they run (API item 18)
    r.Use(middleware.RequestContext(deps.Log))   // request_id + http.request.completed
    r.Use(middleware.Recovery(deps.Log))         // panic → error.unhandled → 500 envelope
    r.Use(middleware.ErrorMapper())              // reads c.Errors once, renders the envelope
    r.Use(middleware.BodyLimit(1<<20, deps.LargerBodies)) // inside ErrorMapper, which renders its 413 (§4, API4)
    v1 := r.Group("/api/v1")
    v1.Use(middleware.Auth(deps.Tokens), middleware.RateLimit(deps.Limiter))
    orders.Mount(v1, deps.Orders)                // each feature's route.go exposes Mount
    return r
}
```

The error-mapper middleware is the single place that does `errors.As(err, &domainErr)` → status + `{error: {code, message}}`, and logs unmapped errors as `error.unhandled` (log or throw, not both — `backend-logging.md` §1). It maps the **last** error in `c.Errors`: the body limit adds its own after the route's.

## 2. sqlc

- The generated types depend on `sql_package`. With `pgx/v5` they're `pgtype.UUID` for uuid and `pgtype.Text` for nullable text, not the types in the table in `backend-go.md` §2. With `database/sql` they're `sql.Null*` for nullable columns. Set the types in `sqlc.yaml`, never by hand in generated code:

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

## 3. Logging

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

- Errors are logged once, in the error-mapper/recovery middleware: `log.Error("error.unhandled", "error_type", fmt.Sprintf("%T", err), "err", err)`. Domain errors that map to 4xx are not logged as errors. For a driver error, found with `errors.As`, log `pgconn.PgError.Code` or `mssql.Error.Number` instead of `err`: SQL Server's message repeats the duplicate value, and PostgreSQL's can quote a value it couldn't parse.
- The error mapper and Recovery also call `c.Set(middleware.ErrorReasonKey, reason)` with the value from `backend-setup.md` §3: the `error.code`, or for a 422 the field paths and error types. `r.NoRoute` reports its 404 through `c.Error` like any other, so it gets one too.
- Use `gin.New()` (not `gin.Default()`) so Gin's own text logger never writes request lines; set `gin.SetMode(gin.ReleaseMode)` outside local.
- sqlc/`database/sql` have no SQL logger by default; if you add one for local debugging, it's DEBUG only and never logs argument values outside local.

Test the scrubber on what the logger writes:

```go
var buf bytes.Buffer
ctx := logging.WithLogger(context.Background(), logging.New(testConfig, &buf))
logging.FromContext(ctx).Warn("authn.login.failure", "password", "hunter2")
if strings.Contains(buf.String(), "hunter2") { t.Error("password not scrubbed") }
```

## 4. Security code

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

### API4 Body limit

`http.MaxBytesReader` only makes the read fail. The route sees a bind error, and the reply becomes a `422` or a `500`. So the middleware refuses a too-large `Content-Length` before reading anything, notices when a chunked body (no `Content-Length`) passes the limit, and answers `413` either way.

Routes that take files get their own limit through `larger`, a little above the file limit in `security-uploads-parsing.md` §3 because a multipart body is bigger than the file in it. Routes bind with `ShouldBind…`, never `Bind…`, which writes its own `400` before the middleware can answer.

```go
// internal/core/http/middleware/body_limit.go
// `larger` maps a path prefix to its own limit; the longest matching prefix wins.
func BodyLimit(maxBytes int64, larger map[string]int64) gin.HandlerFunc {
    return func(c *gin.Context) {
        limit, longest := maxBytes, 0
        for prefix, n := range larger {
            if len(prefix) > longest && strings.HasPrefix(c.Request.URL.Path, prefix) {
                limit, longest = n, len(prefix)
            }
        }
        if c.Request.ContentLength > limit {
            _ = c.Error(core.PayloadTooLarge{})
            c.Abort()
            return
        }
        body := &limitedBody{ReadCloser: http.MaxBytesReader(c.Writer, c.Request.Body, limit)}
        c.Request.Body = body
        c.Next()
        if body.exceeded && !c.Writer.Written() {
            _ = c.Error(core.PayloadTooLarge{}) // the last error wins, whatever the route made of the failed read
        }
    }
}

// limitedBody remembers that the limit was passed.
type limitedBody struct {
    io.ReadCloser
    exceeded bool
}

func (b *limitedBody) Read(p []byte) (int, error) {
    n, err := b.ReadCloser.Read(p)
    var tooLarge *http.MaxBytesError
    if errors.As(err, &tooLarge) {
        b.exceeded = true
    }
    return n, err
}
```

```go
// internal/core/errors.go — a DomainError, like every feature's own
type PayloadTooLarge struct{}

func (PayloadTooLarge) Error() string   { return "Request body too large." }
func (PayloadTooLarge) StatusCode() int { return http.StatusRequestEntityTooLarge }
func (PayloadTooLarge) Code() string    { return "payload_too_large" }
```
