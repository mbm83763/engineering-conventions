# Backend Setup: `app/core/`, Gateway & Connections

What a backend sets up once and every feature relies on. Load it for a new service, or to change
`app/core/`, the gateway, a middleware or the database connection. An ordinary endpoint needs only
`backend-architecture.md`. The code is in the stack's own setup file: `backend-fastapi-setup.md` (with
`backend-fastapi-logging.md`), `backend-aspnet-setup.md` or `backend-go-setup.md`. Hono's is in
`backend-hono.md`, under "Structure and gateway", "Logging" and "Security code".

## Table of contents
1. [Folders](#1-folders)
2. [Gateway and middleware](#2-gateway-and-middleware)
3. [Startup and request log](#3-startup-and-request-log)
4. [Database connection and identities](#4-database-connection-and-identities)

---

## 1. Folders

Shown for Hono; names and casing per stack are in the stack's file.

```
app/core/                            # app-wide, shared across features
├── db.ts                            # Singleton — one connection pool/client
├── config.ts                        # Singleton — one loaded config instance
├── base-repository.ts               # Template Method — fixed CRUD skeleton
├── base-service.ts                  # Template Method — fixed execution skeleton
├── unit-of-work.ts                  # transaction boundary spanning >1 repository (backend-architecture.md → Transactions)
├── secrets.ts                       # loads secrets from env/vault — never hardcoded, never logged
├── logging.ts                       # Singleton — one logging setup: format, level, scrubbing, request context (see backend-logging.md)
└── http/                            # app-wide API conventions
    ├── envelope.ts                  # the {data, meta, error} shape every response uses
    ├── error-mapper.ts              # maps exception classes → HTTP status codes
    ├── jobs.ts                      # job-status table/repository for async long-running work
    └── middleware/                  # Decorator — each middleware adds one behavior, chained in order
        ├── request-context.middleware.ts # first in the chain after security headers and CORS — request ID + http.request.completed log
        ├── auth.middleware.ts       # OAuth2 / signed API key check, enforces token scope
        ├── rate-limit.middleware.ts # per-client request limits
        ├── etag.middleware.ts       # conditional GET / 304 support
        ├── idempotency.middleware.ts # dedupes writes by Idempotency-Key header
        └── cors.middleware.ts       # explicit allow-list of origins/methods, never `*` with credentials

app/gateway.ts                        # Facade + Chain of Responsibility — composes the middleware
                                       # chain (security headers → CORS → request context → auth → rate limit → idempotency → route) in one place
```

- `base-repository.ts`'s Template Method skeleton should accept an optional
  transaction/session handle rather than always opening its own connection.

## 2. Gateway and middleware

The names are the API items in `backend-architecture.md`.

- **Front APIs with a Gateway:** `app/gateway.ts` — a **Facade** over the whole API that also implements the middleware order as a **Chain of Responsibility**: security headers → CORS → request context → auth → rate limit → idempotency → ETag → route. Every feature's `route.ts` mounts behind it; none of them reimplement these concerns.
- **Rate Limit & Throttle:** `app/core/http/middleware/rate-limit.middleware.ts`, a **Decorator** in the shared middleware chain — applies per-client limits before a request ever reaches a feature's `route.ts`.
- **Authenticate Properly:** `app/core/http/middleware/auth.middleware.ts` validates OAuth 2.0 tokens or signed API keys — never plaintext credentials — and attaches the resolved identity + scopes to the request for `manager.ts` to check.
- **Cache with ETags:** `app/core/http/middleware/etag.middleware.ts` hashes the assembled response body (the `responses/` DTO, after detachment — never a tracked entity) and handles `If-None-Match` → `304`. If that hash is expensive to recompute per request, `repository.proxy.ts` (**Proxy**) is where you'd cache the *underlying detached data* so the repository read is cheap — but the hash itself is computed from the response shape, not from repository/entity state.
- **Explicit CORS Policy:** `app/core/http/middleware/cors.middleware.ts` allow-lists origins, methods, and headers explicitly; never wildcard origins when credentials/cookies are involved. **Expose `Retry-After` and `X-Request-ID`** (`expose_headers` / `exposeHeaders` / `WithExposedHeaders` / `ExposeHeaders`): neither is CORS-safelisted, so without it the browser hides the wait on a `429` and the id a user quotes when reporting an error. CORS goes outside any middleware that writes its own reply (below).
- **Never Log or Return Secrets:** `app/core/secrets.ts` is the only place secrets are loaded from; `error-mapper.ts` and any logging middleware must scrub known secret field names before writing to logs or returning error details to a client. Logging setup, request IDs, levels and what each layer logs, per stack, are in `backend-logging.md`.
- Inbound requests have a header/read timeout at the app server, so a slow or partial request can't tie up a worker or create a request-desync timing window (`security-cicd-and-deploy.md` §5).

**CORS goes outside any middleware that writes its own reply** (request context's 413 or 500, a rate limit's 429): a reply written before CORS runs carries no CORS headers, and the browser hides it from the page.

## 3. Startup and request log

The rules, fields and levels are in `backend-logging.md`.

| Part | Logs | Never |
|---|---|---|
| **Startup** (`app/core/logging.*` + entry point) | One `app.started` (INFO) with `service`, `env`, `version` and a non-secret config summary | The whole settings object, unless secrets are masked types (`SecretStr`) |
| **Request-context middleware** (`middleware/request-context.*`, first in the gateway chain after security headers and CORS) | Accept `X-Request-ID` if it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generate one. Bind it to the log context and echo it back in the `X-Request-ID` response header. On the way out, one `http.request.completed` with `method`, `route` (the full template, e.g. `/api/v1/orders/{id}`), `status`, `duration_ms`: INFO, WARNING for a 4xx and ERROR for a 5xx, which also carry `reason` (the envelope's `error.code`, or for a 422 the field paths and error types, with `*` for a key the caller made up: an unknown field, a dictionary key that isn't a plain name) | Headers, bodies, query strings, submitted values |

## 4. Database connection and identities

- **The app connects as its own identity** with only the grants it uses (`SELECT, INSERT` on specific tables, for example). Never `db_owner`, `sysadmin`, or the database's admin user.
- **Schema changes run as a different identity** from the app's, so a compromised app can't alter or drop tables.
- **Prefer managed identity / Entra ID auth** over SQL passwords. When a password is unavoidable, it comes from the secrets loader (`security-errors-logging.md` §8).
- **The required grants are documented** next to the schema (the model file's module docstring, or the header of the generated migration), so whoever applies them doesn't have to guess.
- **Connections are encrypted:** `Encrypt=yes` (SQL Server, ODBC Driver 18 defaults to it) and `sslmode=require` or stricter (PostgreSQL) (`security-auth-crypto.md` A04).
- **Every connection has a statement timeout:** driver/statement timeout in the connection config (Python), pool `statement_timeout` / `query_timeout` (TypeScript), `CommandTimeout` (.NET).
