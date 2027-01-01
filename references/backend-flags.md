# Backend Flags

What to look for when reviewing backend code, with `reviewing.md`. Writing code doesn't need this file:
each flag is the mistake side of a rule, nearly always in the file its heading names. Cite that file and section, or the
OWASP ID, as the source of a finding. Azure Functions and the FastAPI logging
setup keep their own Flags at the end of their file.

## Table of contents
1. [Database](#1-database)
2. [Logging](#2-logging)
3. [FastAPI](#3-fastapi)
4. [Web and API security](#4-web-and-api-security)
5. [Go](#5-go)
6. [ASP.NET Core](#6-aspnet-core)
7. [Hono](#7-hono)

---

## 1. Database

From `backend-database.md`, `backend-database-sqlite.md` and `backend-setup.md` §4.

- An unnamed constraint or index, or a table/column name that breaks the naming rules
- A sequential integer ID exposed in an API or URL
- An idempotent write with no unique constraint behind it
- `FLOAT`/`REAL` for money; a timestamp that isn't UTC (`DATETIME`, `timestamp` without tz, `GETDATE()`, `now()` without tz)
- An enum stored as an ordinal
- `NVARCHAR(MAX)`/`text` for a field with a known bound, or JSON columns that get filtered or joined on
- A nullable column with no reason, or a foreign key with no index
- An invariant enforced only in app code when a constraint could hold it
- A shared, editable row with no concurrency token
- An UPDATE or DELETE on audited/versioned history
- A list query with no bound, or OFFSET pagination on a large growing table
- An N+1 pattern (a query inside a loop over rows)
- A model or HTTP call made while a transaction is open
- The app connecting as an admin/owner identity, or with grants it doesn't use
- SQL Server: a table clustered on a UUIDv7, a row comparison `(a, b) < (x, y)`, `IS 1`/`IS TRUE` (or SQLAlchemy `.is_(True)` on a boolean column), `OFFSET` without `ORDER BY`, `MERGE` for upserts, legacy `DATETIME`
- SQLite: a non-`STRICT` table; `foreign_keys` not enabled on every connection; no `busy_timeout`/WAL; more than one write connection, or write transactions without `BEGIN IMMEDIATE`; timestamps in mixed or variable-width formats; money as `REAL`; the DB file inside the repo or web root, or copied while open
- A type read back from the database that differs from the table in `backend-database.md` §3, because the ORM or driver mapping was never set (§3.1 in `backend-database.md`)

## 2. Logging

From `backend-logging.md` and `backend-setup.md` §3.

- `print` / `console.log` / `Console.WriteLine` / `fmt.Println` / the stdlib `log` package, or a feature module configuring handlers, formats or levels
- Values interpolated into the message (`f"..."`, template literals, `$"..."`, `%s` for event data) instead of fields
- Free-text messages instead of `<area>.<noun>.<verb/outcome>` event names; a renamed event with no changelog entry
- camelCase or PascalCase field names (`requestId`, `OrderId`) where snake_case is the house form
- No request-context middleware, it isn't directly inside security headers and CORS, or an incoming `X-Request-ID` accepted without validating the pattern
- A 4xx or 5xx `http.request.completed` at INFO when logs are exported at WARNING and up, or a `reason` carrying submitted values
- A log line inside a request with no `request_id`
- An exception logged as an error *and* re-raised (log-and-throw), or logged anywhere other than the error mapper
- 4xx client errors logged at ERROR
- Request/response bodies, `Authorization`/`Cookie` headers, or URLs with query strings in logs
- Prompt/completion content, API keys or upstream error bodies logged by an adapter
- An outbound call with no `duration_ms`/`status` event, or retries with no WARNING
- `EnableSensitiveDataLogging`, SQLAlchemy `echo=True`, or Drizzle `logger: true` outside local dev
- Format or level hardcoded per environment in code instead of read from config
- No scrubbing filter / `redact` / redaction configured in the logging setup (see also `security-errors-logging.md` §7)
- Per-item logging in a loop or batch instead of one summary event
- Health-check requests in the request log at INFO
- A business state change or security event with no test asserting it's logged

## 3. FastAPI

From `backend-fastapi.md`, `backend-fastapi-setup.md` and `security-errors-logging.md` §6.

- SQLAlchemy: plain `DateTime` on SQL Server, or a naive datetime crossing the repository; legacy `Column()`/`session.query()` in new code; `Enum(...)` without `values_callable`.
- A field assigned on a row that a repository read returned (`order.notes = …`, `setattr`): the row is detached, so the change is lost without an error
- `@app.middleware("http")` or `BaseHTTPMiddleware`; a header middleware that isn't outermost, so a 413, 429 or 500 written by another middleware goes out without its headers
- No handler for Starlette's `HTTPException`: a 404, a 405 and every `raise HTTPException` answer `{"detail": …}` instead of the envelope
- An engine without `hide_parameters=True`; a database error logged with its message
- One body limit for every route while some of them accept files
- An `@app.exception_handler(Exception)`: behind the request-context middleware it never runs, and without that middleware its replies have no CORS headers or `X-Request-ID`

## 4. Web and API security

From `security-web-api.md`, and `security-integrations.md` for SSRF, A08 and API10.

**A01 Broken access control**
- A route with no auth dependency and no comment explaining why it's public
- A repository query fetching an owned resource by ID alone
- Owner/tenant/user ID read from the request body or query string for authorization
- `403` vs `404` revealing whether another caller's resource exists
- `IgnoreQueryFilters()` outside an admin repository, or without a justification comment

**A01 / API7 SSRF**
- Outbound `httpx`/`fetch`/`HttpClient`/`http.Client` call with a caller-supplied URL and no host allow-list, or with redirects followed

**A02 Misconfiguration**
- `debug=True`, a developer exception page, or verbose errors not gated on environment
- Exception message / stack trace / SQL text returned in an error body
- Swagger/OpenAPI UI exposed unauthenticated in a non-local config
- No security-header middleware; CSP absent, or using `unsafe-inline`/`unsafe-eval` for scripts
- CORS `allow_origins=["*"]` together with `allow_credentials=True`

**A05 Injection**
- Any string-built query, even with "trusted" or "already validated" input
- `ORDER BY` / column / table name taken from a request param without an allow-list
- `sql.raw()`, `FromSqlRaw`/`ExecuteSqlRaw`, `text()`, or Go `Query`/`Exec` built with f-strings, concatenation or `fmt.Sprintf`
- `shell=True`, `child_process.exec`, `exec.Command("sh", "-c", …)`, `eval`, `exec`, or `new Function` on anything derived from input
- A template string compiled from input (`Template(user_text)`, `Environment().from_string(user_text)`)
- An XML parser on untrusted input left at defaults (DTD/external entities enabled), or XML accepted where JSON would do
- A CSV/XLSX export built from user data without neutralizing leading `= + - @` (formula injection — `security-uploads-parsing.md` §10)

**A06 Insecure design**
- A server endpoint accepting a client-computed price, total, eligibility, or status as authoritative
- A later step of a multi-step flow that doesn't verify the earlier step was completed by the same caller
- A status changed directly from input instead of through the state machine
- A read-then-write on a counter, balance, or single-use resource with no lock or conditional update

**A08 Integrity**
- A webhook handler that parses or acts on the payload before verifying the signature
- Signature computed over re-serialized JSON instead of the raw body
- No timestamp window or replay check
- A missing or malformed signature or timestamp header that answers 500 instead of a rejection
- Any unsafe deserializer reachable from input
- A CDN `<script>` with no `integrity` attribute or no pinned version

**A09 Security logging**
- An authn/authz failure path that returns without logging
- Input concatenated into a log message
- A token, password, OTP, or unmasked sensitive identifier in a log line or exception message

**A10 Exceptional conditions**
- `except Exception: pass`, an empty `catch`, or catch-log-continue on a security- or consistency-critical path
- An allow/deny decision whose default or `else` branch allows
- An outbound HTTP/DB call with no timeout
- A retry loop with no cap, or retries on a non-idempotent write

**API Security Top 10**
- A write schema that accepts unknown fields (mass assignment)
- A repository update that takes a free-form dict, `**kwargs` or `Partial<Entity>` instead of a patch type limited to updatable fields (`backend-architecture.md` → Typed in, typed out)
- An ORM entity/model returned directly instead of a `responses/` DTO
- A `limit` param with no enforced maximum; no request-body size limit, or one that checks only `Content-Length` (chunked bodies pass), or a limit whose error the app turns into a `400`, `422` or `500` instead of a `413`

**API10 Unsafe consumption of APIs**
- An adapter passing a third-party payload to `service.ts` without validating it
- An input value placed in an outbound URL path without encoding

## 5. Go

From `backend-go.md` and `backend-go-setup.md`.

- sqlc: `pgtype.*`, `sql.Null*` or `any` in a repository signature.
- Go/sqlc: generated code edited by hand or out of date with the migrations (`sqlc diff` fails); SQL built with `fmt.Sprintf` instead of parameters
- `c.Bind…` instead of `c.ShouldBind…`: it writes a bare `400`, past the error mapper and the body limit
- A package-level `var db *sql.DB`, config or logger instead of one passed down from `main.go`

## 6. ASP.NET Core

From `backend-aspnet.md` and `backend-aspnet-setup.md`.

- EF Core: `DateTime` with no UTC converter.
- ASP.NET Core `X-Request-ID` set directly on the response instead of in `Response.OnStarting` (missing from every 500)
- `[DisableRequestSizeLimit]` on a route instead of `[RequestSizeLimit]` with a number
- `BodyLimitMiddleware` before `UseRouting`: a route's own larger limit isn't applied yet

## 7. Hono

From `backend-hono.md` and `backend-hono-setup.md`.

- Drizzle: `numeric` turned into a JS `number`; `text({ enum })` with no CHECK.
- Hono `route` read from `c.req.routePath` (removed in Hono 5, so the field silently disappears)
- `bodyLimit` with no `onError`, or an `app.onError` that turns an `HTTPException` into a `500`
- A route's own larger `bodyLimit` under a smaller one on `*` or `/api/*`: the outer one refuses the upload first
