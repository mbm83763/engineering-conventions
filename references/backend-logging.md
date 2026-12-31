# Backend Logging (Python / TypeScript / C# / Go)

Operational logging for the house backends: FastAPI (and Python on Azure
Functions), Hono, ASP.NET Core + EF Core, and Go (Gin). This file owns **setup, request
context, levels, and what each layer logs**. The **security event vocabulary**,
the never-log list, and the scrubbing filter live in `security-errors-logging.md` §7 —
security events use those names and fields, and everything here builds on them.

## Table of contents
1. [Rules (all stacks)](#1-rules-all-stacks)
2. [Fields](#2-fields)
3. [Levels](#3-levels)
4. [What each layer logs](#4-what-each-layer-logs)
5. [Setup per stack](#5-setup-per-stack)
6. [Testing](#6-testing)
- [Flags](#flags)

---

## 1. Rules (all stacks)

1. **Structured only.** Every log call is an **event name** plus **fields** — never values interpolated into the message (`f"..."`, template literals, `$"..."`). Structure is what makes logs searchable, and it stops newlines in input from forging log lines (A09).
2. **Event names follow `<area>.<noun>.<verb/outcome>`**, the same scheme as `security-errors-logging.md` §7: `http.request.completed`, `audit.result.saved`, `judge.call.failed`. Event names are a contract — alerts and dashboards depend on them — so renaming one goes in the changelog.
3. **One setup, in `app/core/logging.*`**, called once at startup (Singleton, like `config` and `db`). Features only *get* a logger — `logging.getLogger(__name__)`, `log()`, `ILogger<T>`, `logging.FromContext(ctx)` — they never configure handlers, formats or levels.
4. **No `print` / `console.log` / `Console.WriteLine` / `fmt.Println` / `log.Printf`** outside `app/core/logging.*`.
5. **JSON when deployed, readable locally.** Format and level come from config (`LOG_FORMAT=json|pretty`, `LOG_LEVEL`; `Logging:LogLevel` in .NET), never hardcoded per environment in code.
6. **Request context is ambient.** The request-context middleware (§4) puts `request_id` into a context variable / async-local scope, so every log line in that request carries it without being passed by hand.
7. **Log or throw, not both.** A layer that raises an exception doesn't also log it as an error — the error mapper is the one place exceptions are logged (§4). Otherwise one failure produces three ERROR lines.
8. **Scrubbing happens in the pipeline**, not at call sites: the `ScrubFilter` (Python), pino `redact` (TS), `Microsoft.Extensions.Compliance.Redaction` (C#), or the slog `ReplaceAttr` scrubber (Go) is configured in the logging setup. The never-log list is `security-errors-logging.md` §7. A database error's message is on it: the message and its parameters repeat the row (an email, a password hash), so log the type, SQLSTATE and stack only.
9. **No bodies, no auth headers, no query strings with tokens.** Request and response bodies, `Authorization`, `Cookie`, and full URLs with query strings never go in logs. Log the route template and status instead.
10. **Mind the volume.** No logging inside hot loops or per item in a batch — log one summary event with counts. Health and readiness probes are excluded from request logs while they answer normally; a probe that answers 4xx or 5xx is logged like any request, or nothing says why traffic stopped. If request logs need sampling, errors and security events are never sampled.

## 2. Fields

Field names are **snake_case in every stack**, so one query works across Python, TS and .NET services.

| Field | On | Notes |
|---|---|---|
| `ts`, `level`, `event`, `logger` | Every line | `ts` in ISO-8601 UTC; `event` is the event name |
| `service`, `env`, `version` | Every line | Set once in setup from config; `version` comes from the SEMVER source of truth |
| `request_id` | Every line inside a request | From the request-context middleware |
| `trace_id`, `span_id` | Every line, when tracing is on | From OpenTelemetry / W3C `traceparent`; don't invent your own |
| `duration_ms` | Timed events | Requests, outbound calls, slow queries |
| `status` | `http.request.completed`, outbound calls | HTTP or provider status |
| `error_type` | Failures | Exception class name; the stack trace goes in the logger's own exception field |
| `actor`, `resource`, `resource_id`, `outcome`, `reason` | Security and business events; `reason` also on a 4xx/5xx `http.request.completed` | Pseudonymous `actor`, per `security-errors-logging.md` §7 |

## 3. Levels

| Level | Use for | Examples |
|---|---|---|
| **DEBUG** | Local diagnostics only; off when deployed | SQL statements, cache hits/misses, guard-by-guard decisions |
| **INFO** | Normal, meaningful events — one per state change, not per step | `app.started`, `http.request.completed`, `audit.result.saved`, `authn.login.success` |
| **WARNING** | Expected but notable; the system handled it | `http.request.completed` for a 4xx, 4xx security events (`authz.denied`, `ratelimit.exceeded`), retries, fallback to a degraded path, outbound call over its latency threshold |
| **ERROR** | An operation failed and someone should look | 5xx responses, `error.unhandled`, final failure after retries |
| **CRITICAL** | The service can't do its job, or a breach indicator | DB unreachable at startup, `authn.token.reuse` |

A client's bad input (400/404/422) is never an ERROR. The one request log line for it is a WARNING (`http.request.completed`, §4), so it reaches an export that keeps WARNING and up; any other line about it is INFO at most, or a WARNING security event per `security-errors-logging.md` §7. A 5xx is an ERROR.

## 4. What each layer logs

| Layer | Logs | Never |
|---|---|---|
| **Startup** (`app/core/logging.*` + entry point) | One `app.started` (INFO) with `service`, `env`, `version` and a non-secret config summary | The whole settings object, unless secrets are masked types (`SecretStr`) |
| **Request-context middleware** (`middleware/request-context.*`, first in the gateway chain after security headers and CORS) | Accept `X-Request-ID` if it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generate one. Bind it to the log context and echo it back in the `X-Request-ID` response header. On the way out, one `http.request.completed` with `method`, `route` (the full template, e.g. `/api/v1/orders/{id}`), `status`, `duration_ms`: INFO, WARNING for a 4xx and ERROR for a 5xx, which also carry `reason` (the envelope's `error.code`, or for a 422 the field paths and error types, with `*` for a key the caller made up: an unknown field, a dictionary key that isn't a plain name) | Headers, bodies, query strings, submitted values |
| **`manager`** (guards) | Guard rejections with a reason — security vocabulary where one applies (`authz.denied`), INFO otherwise | A log line for every guard that passed |
| **`service`** | Business state changes, one event each (`order.payment.captured`), with ids and outcome. A log line isn't the durable business-event record; when the project tracks business events, see `product-analytics.md` §7 | Step-by-step narration ("starting", "calling repo") |
| **`adapters/`** | Every outbound call: `<provider>.call.completed` / `.failed` with `operation`, `status`, `duration_ms`, `attempt`. Each retry is a WARNING. LLM calls add `model`, `input_tokens`, `output_tokens`, `finish_reason` | Prompt or completion content (unless masked, DEBUG, local only — `security-llm-agentic.md`), API keys, full upstream error bodies |
| **`repository`** | Nothing at INFO. ORM SQL logging is DEBUG and local only | Parameter values (EF `EnableSensitiveDataLogging`, SQLAlchemy `echo`, Drizzle `logger`) outside local dev |
| **`error-mapper`** | The only place exceptions are logged: 5xx as ERROR with the stack (`error.unhandled` for unmapped ones; in FastAPI those are caught in the request-context middleware); 4xx not logged as errors. It also leaves `reason` on the request for the request-context middleware to log; only the Azure Functions decorator, which has no such place, reads it from the reply | The exception message on the wire (`security-errors-logging.md` §6) |
| **`events/` subscribers, `commands/`** | Start, completion and failure of each job/command with its id and `duration_ms`; the final failure after retries is an ERROR | The job's payload |

Gateway order becomes: security headers → CORS → **request context** → auth → rate limit → idempotency → ETag → route (see `backend-architecture.md` item 13). CORS is outside request context so the replies request context writes itself (a 413, an unmapped 500) still carry CORS headers; a browser can't read a response without them.

---

## 5. Setup per stack

The logging setup, the request-context middleware and usage examples are
under "Logging" in the stack's file: `backend-fastapi-logging.md` (also Azure Functions and
Application Insights), `backend-hono.md`, `backend-aspnet.md`,
`backend-go.md`. All four write the same events and fields.

## 6. Testing

Each feature's tests assert the events that matter (business state changes, guard rejections, security events), and that a sensitive value never reaches the output. A scrubbing test reads what the configured handler writes, not the captured records. Examples: "Testing logs" in the stack's file.

---

## Flags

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
