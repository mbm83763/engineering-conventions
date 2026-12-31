# Backend Logging (Python / TypeScript / C# / Go)

Operational logging for the house backends: FastAPI (and Python on Azure
Functions), Hono, ASP.NET Core + EF Core, and Go (Gin). This file owns **setup, request
context, levels, and what each layer logs**. The **security event vocabulary**,
the never-log list, and the scrubbing filter live in `security-topics.md` §7 —
security events use those names and fields, and everything here builds on them.

## Table of contents
1. [Rules (all stacks)](#1-rules-all-stacks)
2. [Fields](#2-fields)
3. [Levels](#3-levels)
4. [What each layer logs](#4-what-each-layer-logs)
5. [Python](#5-python)
6. [TypeScript (Hono)](#6-typescript-hono)
7. [C# (ASP.NET Core + EF Core)](#7-c-aspnet-core--ef-core)
8. [Go (Gin)](#8-go-gin)
9. [Testing](#9-testing)
- [Flags](#flags)

---

## 1. Rules (all stacks)

1. **Structured only.** Every log call is an **event name** plus **fields** — never values interpolated into the message (`f"..."`, template literals, `$"..."`). Structure is what makes logs searchable, and it stops newlines in input from forging log lines (A09).
2. **Event names follow `<area>.<noun>.<verb/outcome>`**, the same scheme as `security-topics.md` §7: `http.request.completed`, `audit.result.saved`, `judge.call.failed`. Event names are a contract — alerts and dashboards depend on them — so renaming one goes in the changelog.
3. **One setup, in `app/core/logging.*`**, called once at startup (Singleton, like `config` and `db`). Features only *get* a logger — `logging.getLogger(__name__)`, `log()`, `ILogger<T>`, `logging.FromContext(ctx)` — they never configure handlers, formats or levels.
4. **No `print` / `console.log` / `Console.WriteLine` / `fmt.Println` / `log.Printf`** outside `app/core/logging.*`.
5. **JSON when deployed, readable locally.** Format and level come from config (`LOG_FORMAT=json|pretty`, `LOG_LEVEL`; `Logging:LogLevel` in .NET), never hardcoded per environment in code.
6. **Request context is ambient.** The request-context middleware (§4) puts `request_id` into a context variable / async-local scope, so every log line in that request carries it without being passed by hand.
7. **Log or throw, not both.** A layer that raises an exception doesn't also log it as an error — the error mapper is the one place exceptions are logged (§4). Otherwise one failure produces three ERROR lines.
8. **Scrubbing happens in the pipeline**, not at call sites: the `ScrubFilter` (Python), pino `redact` (TS), `Microsoft.Extensions.Compliance.Redaction` (C#), or the slog `ReplaceAttr` scrubber (Go) is configured in the logging setup. The never-log list is `security-topics.md` §7.
9. **No bodies, no auth headers, no query strings with tokens.** Request and response bodies, `Authorization`, `Cookie`, and full URLs with query strings never go in logs. Log the route template and status instead.
10. **Mind the volume.** No logging inside hot loops or per item in a batch — log one summary event with counts. Health and readiness probes are excluded from request logs. If request logs need sampling, errors and security events are never sampled.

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
| `actor`, `resource`, `resource_id`, `outcome`, `reason` | Security and business events; `reason` also on a 4xx/5xx `http.request.completed` | Pseudonymous `actor`, per `security-topics.md` §7 |

## 3. Levels

| Level | Use for | Examples |
|---|---|---|
| **DEBUG** | Local diagnostics only; off when deployed | SQL statements, cache hits/misses, guard-by-guard decisions |
| **INFO** | Normal, meaningful events — one per state change, not per step | `app.started`, `http.request.completed`, `audit.result.saved`, `authn.login.success` |
| **WARNING** | Expected but notable; the system handled it | `http.request.completed` for a 4xx, 4xx security events (`authz.denied`, `ratelimit.exceeded`), retries, fallback to a degraded path, outbound call over its latency threshold |
| **ERROR** | An operation failed and someone should look | 5xx responses, `error.unhandled`, final failure after retries |
| **CRITICAL** | The service can't do its job, or a breach indicator | DB unreachable at startup, `authn.token.reuse` |

A client's bad input (400/404/422) is never an ERROR. The one request log line for it is a WARNING (`http.request.completed`, §4), so it reaches an export that keeps WARNING and up (§5); any other line about it is INFO at most, or a WARNING security event per `security-topics.md` §7. A 5xx is an ERROR.

## 4. What each layer logs

| Layer | Logs | Never |
|---|---|---|
| **Startup** (`app/core/logging.*` + entry point) | One `app.started` (INFO) with `service`, `env`, `version` and a non-secret config summary | The whole settings object, unless secrets are masked types (`SecretStr`) |
| **Request-context middleware** (`middleware/request-context.*`, first in the gateway chain after CORS) | Accept `X-Request-ID` if it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generate one. Bind it to the log context and echo it back in the `X-Request-ID` response header. On the way out, one `http.request.completed` with `method`, `route` (the full template, e.g. `/api/v1/orders/{id}`), `status`, `duration_ms`: INFO, WARNING for a 4xx and ERROR for a 5xx, which also carry `reason` (the envelope's `error.code`, or for a 422 the field paths and error types) | Headers, bodies, query strings, submitted values |
| **`manager`** (guards) | Guard rejections with a reason — security vocabulary where one applies (`authz.denied`), INFO otherwise | A log line for every guard that passed |
| **`service`** | Business state changes, one event each (`order.payment.captured`), with ids and outcome. A log line isn't the durable business-event record; when the project tracks business events, see `product-analytics.md` §7 | Step-by-step narration ("starting", "calling repo") |
| **`adapters/`** | Every outbound call: `<provider>.call.completed` / `.failed` with `operation`, `status`, `duration_ms`, `attempt`. Each retry is a WARNING. LLM calls add `model`, `input_tokens`, `output_tokens`, `finish_reason` | Prompt or completion content (unless masked, DEBUG, local only — `security-llm-agentic.md`), API keys, full upstream error bodies |
| **`repository`** | Nothing at INFO. ORM SQL logging is DEBUG and local only | Parameter values (EF `EnableSensitiveDataLogging`, SQLAlchemy `echo`, Drizzle `logger`) outside local dev |
| **`error-mapper`** | The only place exceptions are logged: 5xx as ERROR with the stack (`error.unhandled` for unmapped ones; in FastAPI those are caught in the request-context middleware, §5); 4xx not logged as errors. In Hono, C# and Go it also leaves `reason` on the request for the request-context middleware to log (§6–8); FastAPI's middleware reads it from the reply | The exception message on the wire (`security-topics.md` §6) |
| **`events/` subscribers, `commands/`** | Start, completion and failure of each job/command with its id and `duration_ms`; the final failure after retries is an ERROR | The job's payload |

Gateway order becomes: CORS → **request context** → auth → rate limit → idempotency → ETag → route (see `backend-architecture.md` item 13). CORS is outside request context so the replies request context writes itself (a 413, an unmapped 500) still carry CORS headers; a browser can't read a response without them.

---

## 5. Python

Stdlib `logging` + `python-json-logger` for JSON output. Feature modules use `logger = logging.getLogger(__name__)` and pass fields in `extra=`, matching the examples in the security files.

```python
# app/core/logging.py
import contextvars
import json
import logging
import logging.config

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_id", default=None)


class ContextFilter(logging.Filter):
    def __init__(self, service: str, env: str, version: str) -> None:
        super().__init__()
        self.static = {"service": service, "env": env, "version": version}

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get()
        for key, value in self.static.items():
            setattr(record, key, value)
        return True


# ScrubFilter: copy the class from security-topics.md §7 into this module, so the
# setup and the scrubbing it relies on live in one file.

# Attributes every LogRecord has, plus the ones ContextFilter adds.
_STANDARD_ATTRS = frozenset(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {
    "message", "asctime", "request_id", "service", "env", "version", "taskName",
}


class FieldsFormatter(logging.Formatter):
    """The stdlib formatter drops `extra=` fields; this appends them as key=value. Strings are
    JSON-quoted, so a newline in a value can't start a forged log line."""

    def format(self, record: logging.LogRecord) -> str:
        line = super().format(record)
        fields = {k: v for k, v in vars(record).items() if k not in _STANDARD_ATTRS and not k.startswith("_")}
        rendered = " ".join(f"{k}={json.dumps(v, default=str) if isinstance(v, str) else v}" for k, v in fields.items())
        if not rendered:
            return line
        head, sep, stack = line.partition("\n")  # fields stay on the first line, before a traceback
        return f"{head} {rendered}{sep}{stack}"


def configure_logging(*, level: str, log_format: str, service: str, env: str, version: str) -> None:
    logging.config.dictConfig({
        "version": 1,
        "disable_existing_loggers": False,
        "filters": {
            "context": {"()": ContextFilter, "service": service, "env": env, "version": version},
            "scrub": {"()": ScrubFilter},
        },
        "formatters": {
            "json": {
                "()": "pythonjsonlogger.json.JsonFormatter",
                "fmt": "%(asctime)s %(levelname)s %(name)s %(message)s",
                "rename_fields": {"asctime": "ts", "levelname": "level", "name": "logger", "message": "event"},
            },
            "pretty": {"()": FieldsFormatter, "fmt": "%(asctime)s %(levelname)-8s %(request_id)s %(name)s %(message)s"},
        },
        # Filters go on the handler, not a logger: logger filters don't run for
        # records propagated up from child loggers.
        "handlers": {"console": {"class": "logging.StreamHandler", "formatter": log_format, "filters": ["context", "scrub"]}},
        "root": {"level": level, "handlers": ["console"]},
        "loggers": {
            "uvicorn.access": {"level": "WARNING"},   # replaced by http.request.completed
            "sqlalchemy.engine": {"level": "WARNING"},
            "httpx": {"level": "WARNING"},
        },
    })
```

```python
# app/core/http/middleware/request_context.py (FastAPI). Pure ASGI, not @app.middleware("http"):
# it reads the error body for `reason`, and streamed responses pass through untouched.
import functools, json, logging, re, time, uuid
from fastapi.routing import iter_route_contexts
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.routing import compile_path
from app.core.http.envelope import error_envelope   # security-topics.md §6
from app.core.logging import request_id_var

REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
PROBES = {"/health", "/ready"}
logger = logging.getLogger(__name__)


@functools.cache
def _templates(app) -> dict[int, list[tuple[re.Pattern[str], str]]]:
    by_route: dict[int, list[tuple[re.Pattern[str], str]]] = {}
    for ctx in iter_route_contexts(app.routes):
        if ctx.path:
            by_route.setdefault(id(ctx.original_route), []).append((compile_path(ctx.path)[0], ctx.path))
    return by_route


def route_template(scope) -> str:
    """The full template, e.g. /api/v1/orders/{order_id}. scope["route"].path is only the part
    inside its own APIRouter(prefix=...): include_router(prefix=...) and outer routers are lost."""
    route = scope.get("route")
    if route is None:
        return "unmatched"
    for regex, template in _templates(scope["app"]).get(id(route), ()):  # a router included twice has two
        if regex.match(scope["path"]):
            return template
    return route.path


def _reason(raw: bytes) -> str | None:
    """Why a 4xx/5xx happened: the field paths and error types of a 422, else the envelope's
    error.code (API item 6) or FastAPI's `detail`. Never the submitted values."""
    try:
        body = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(body, dict):
        return None
    error = body.get("error")
    code, details = (error.get("code"), error.get("details")) if isinstance(error, dict) else (body.get("detail"),) * 2
    if isinstance(details, list):
        fields = [f"{'.'.join(map(str, e['loc']))}: {e.get('type')}" for e in details if isinstance(e, dict) and e.get("loc")]
        code = "; ".join(fields) or code
    return code[:300] if isinstance(code, str) and code else None


class RequestContextMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        incoming = next((v.decode("latin-1") for k, v in scope["headers"] if k == b"x-request-id"), "")
        request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
        token = request_id_var.set(request_id)
        scope.setdefault("state", {})["request_id"] = request_id
        start, status, started, error_body = time.perf_counter(), 500, False, bytearray()

        async def send_wrapper(message) -> None:
            nonlocal status, started
            if message["type"] == "http.response.start":
                status, started = message["status"], True
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
            elif message["type"] == "http.response.body" and status >= 400:
                error_body.extend(message.get("body", b"")[: 4096 - len(error_body)])
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            # Starlette runs an Exception handler outside every middleware, so its 500 would miss CORS
            # and X-Request-ID: unmapped errors are logged and answered here instead.
            logger.exception("error.unhandled", extra={"route": route_template(scope)})
            if not started:
                body = error_envelope("internal_error", "Something went wrong.", request_id)
                await JSONResponse(body, status_code=500)(scope, receive, send_wrapper)
        finally:
            fields = {
                "method": scope["method"],
                "route": route_template(scope),
                "status": status,
                "duration_ms": round((time.perf_counter() - start) * 1000, 1),
            }
            if status >= 400:
                fields["reason"] = _reason(bytes(error_body))
            level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
            if fields["route"] not in PROBES:   # §1 rule 10
                logger.log(level, "http.request.completed", extra=fields)
            request_id_var.reset(token)

# app/gateway.py: Starlette runs the last-registered middleware first (outermost). CORS is
# registered after it, so request context's own 413 and 500 replies still carry CORS headers:
#   app.add_middleware(AuthMiddleware)              # ... the rest of the chain
#   app.add_middleware(RequestContextMiddleware)
#   app.add_middleware(CORSMiddleware, ...)         # last = outermost (backend-architecture.md item 18)
# See backend-architecture.md → Stack-specific notes → Middleware order.
```

```python
# Usage in a feature
logger.info("audit.result.saved", extra={"correlation_id": cid, "framework": fw.version, "overall_score": score})
logger.warning("judge.call.retry", extra={"attempt": attempt, "status": exc.status_code, "duration_ms": ms})
```

- **Don't:** `logger.info(f"saved {cid}")`, or `logger.info("saved %s", cid)` for event data — the value ends up in the message, not a field.
- `logger.exception(...)` appears only in the error mapper, and for unmapped errors in the request-context middleware above.
- **Python on Azure Functions:**
  - The worker already attaches a handler to the root logger that forwards to the host, so `configure_logging` must **not** add a `StreamHandler` there (lines would duplicate). Instead, attach `ContextFilter` and `ScrubFilter` to the existing root handlers.
  - Set levels in `host.json` → `logging.logLevel`.
  - The default pipeline forwards only the message and level, so `extra` fields don't reach Application Insights as custom dimensions. Use `azure-monitor-opentelemetry` (`configure_azure_monitor()`) to keep them, set up as in **Application Insights** below: logs only, instrumentations off, filters on its handler.
  - Use the caller's correlation header, or `context.trace_context`, as `request_id`.
- **Application Insights** (FastAPI on App Service; the same setup for Functions), in `app/core/telemetry.py`, called after `configure_logging`. Tested with `InMemoryLogRecordExporter` (§9).
  - **Logs only, every instrumentation off.** Automatic request and dependency tracing records full URLs: emails in paths, filters in query strings. `http.request.completed` already records the route template.
  - **Set `OTEL_TRACES_EXPORTER=none` and `OTEL_METRICS_EXPORTER=none`.** `azure-monitor-opentelemetry` 1.8.x overwrites the `disable_tracing`/`disable_metrics` arguments with what these say.
  - **Export WARNING and up**, so every 4xx and 5xx (§3) reaches it and INFO stays on stdout.
  - **`ContextFilter` and `ScrubFilter` go on the OTel `LoggingHandler` itself**, since filters on the console handler don't run for it. Drop records from loggers starting with `azure.` or `opentelemetry.`, or the exporter's own warnings loop.

```python
# app/core/telemetry.py
EXPORT_LEVEL = logging.WARNING
# Every library the distro can instrument; a test checks this still covers its list after an upgrade.
INSTRUMENTATIONS = ("azure_sdk", "django", "fastapi", "flask", "httpx", "httpx2", "psycopg2", "requests", "urllib", "urllib3")


class DropTelemetryLoggers(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return not record.name.startswith(("azure.", "opentelemetry."))  # exporter warnings would loop


def setup_telemetry(*, connection_string: str, service: str, env: str, version: str) -> bool:
    if not connection_string:
        return False
    from azure.monitor.opentelemetry import configure_azure_monitor  # heavy: import only when exporting
    from opentelemetry.instrumentation.logging.handler import LoggingHandler
    from opentelemetry.sdk.resources import Resource

    os.environ["OTEL_TRACES_EXPORTER"] = "none"  # what actually turns spans and metrics off (1.8.x)
    os.environ["OTEL_METRICS_EXPORTER"] = "none"
    configure_azure_monitor(
        connection_string=connection_string,
        resource=Resource.create({"service.name": service, "service.version": version, "deployment.environment": env}),
        disable_tracing=True,
        disable_metrics=True,
        enable_live_metrics=False,
        enable_performance_counters=False,
        instrumentation_options={name: {"enabled": False} for name in INSTRUMENTATIONS},
    )
    handlers = [h for h in logging.getLogger().handlers if isinstance(h, LoggingHandler)]
    for handler in handlers:
        handler.setLevel(EXPORT_LEVEL)
        handler.addFilter(DropTelemetryLoggers())
        handler.addFilter(ContextFilter(service, env, version))
        handler.addFilter(ScrubFilter())
    return bool(handlers)
```

## 6. TypeScript (Hono)

`pino` on Node/Bun, with Hono's built-in `requestId()` middleware and `AsyncLocalStorage` for context. Usage is `log().info({ ...fields }, 'event.name')` — **fields first, event name second** (pino's argument order).

```ts
// app/core/logging.ts
import { AsyncLocalStorage } from 'node:async_hooks';
import pino, { type Logger } from 'pino';
import { config } from './config';

export const rootLogger = pino({
  level: config.logLevel,
  messageKey: 'event',
  base: { service: config.service, env: config.env, version: config.version },
  timestamp: () => `,"ts":"${new Date().toISOString()}"`,
  formatters: { level: (label) => ({ level: label }) },
  redact: {   // security-topics.md §7 never-log list
    paths: ['password', 'otp', 'token', 'access_token', 'refresh_token', 'secret', 'card_number', 'cvv',
            '*.password', '*.token', '*.secret', 'headers.authorization', 'headers.cookie'],
    censor: '***',
  },
  transport: config.logFormat === 'pretty' ? { target: 'pino-pretty' } : undefined,
});

const store = new AsyncLocalStorage<Logger>();
export const log = (): Logger => store.getStore() ?? rootLogger;
export const withLogger = <T>(logger: Logger, fn: () => Promise<T>) => store.run(logger, fn);
```

```ts
// app/core/http/middleware/request-context.middleware.ts
import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';   // Hono 5 removed c.req.routePath
import { rootLogger, withLogger } from '../../logging';

declare module 'hono' {
  interface ContextVariableMap { errorReason?: string }   // set by the error mapper, logged here
}
const PROBES = new Set(['/health', '/ready']);

export const requestContext = (): MiddlewareHandler => async (c, next) => {
  const logger = rootLogger.child({ request_id: c.get('requestId') });
  const start = performance.now();
  await withLogger(logger, async () => {
    let status = 500;
    try {
      await next();
      status = c.res.status;
    } finally {
      const matched = routePath(c, -1);   // the handler's template; a wildcard means only middleware matched
      const route = matched.endsWith('*') ? 'unmatched' : matched;
      if (!PROBES.has(route)) {
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        logger[level](
          { method: c.req.method, route, status, duration_ms: Math.round(performance.now() - start),
            reason: status >= 400 ? c.get('errorReason') : undefined },   // pino drops undefined fields
          'http.request.completed',
        );
      }
    }
  });
};

// app/gateway.ts — first in the chain after cors(): a reply written before cors() runs has no CORS headers
import { cors } from 'hono/cors';
import { requestId } from 'hono/request-id';
app.use('*', cors(corsOptions));                                   // backend-architecture.md item 18
app.use('*', requestId({ limitLength: 64 }), requestContext());  // requestId echoes X-Request-Id
```

```ts
// Usage in a feature
log().info({ order_id: order.id, outcome: 'captured' }, 'order.payment.captured');
log().warn({ provider: 'stripe', attempt, status, duration_ms }, 'payments.call.retry');
```

- **Don't:** `` log().info(`captured ${order.id}`) `` or `console.log(...)`.
- Errors are logged once, in `app.onError` (the error mapper), as `log().error({ err, error_type: err.name }, 'error.unhandled')`. Pino serialises `err` with its stack.
- `app.onError` and `app.notFound` also call `c.set('errorReason', reason)` with the value from §4: the `error.code`, or for a 422 the field paths and error types.
- Drizzle: `drizzle(client, { logger: config.env === 'local' })`.
- **Cloudflare Workers:** no pino. Use a small `log()` wrapper in `app/core/logging.ts` that writes `console.log(JSON.stringify({ ts, level, event, ...fields }))`, with the same redaction list applied before stringifying. Workers Logs indexes JSON fields.

## 7. C# (ASP.NET Core + EF Core)

Built-in `Microsoft.Extensions.Logging` with the JSON console formatter (or the OpenTelemetry exporter). Inject `ILogger<T>`, and use **message templates** or source-generated `[LoggerMessage]` methods. Template placeholders are **snake_case** so field names match the other stacks (suppress CA1727 in `.editorconfig`).

```csharp
// Program.cs (app/core/Logging.cs extension method in practice)
builder.Logging.ClearProviders();
if (builder.Environment.IsDevelopment())
    builder.Logging.AddSimpleConsole(o => { o.IncludeScopes = true; o.SingleLine = true; });
else
    builder.Logging.AddJsonConsole(o => { o.IncludeScopes = true; o.UseUtcTimestamp = true; o.TimestampFormat = "O"; });

builder.Services.AddRedaction();   // Microsoft.Extensions.Compliance.Redaction
builder.Logging.EnableRedaction(); // redacts [LoggerMessage] params marked with a data classification

builder.Services.AddDbContext<AppDbContext>(o =>
{
    o.UseSqlServer(connectionString);
    if (builder.Environment.IsDevelopment())
        o.EnableSensitiveDataLogging().EnableDetailedErrors();  // never outside local dev
});
```

```jsonc
// appsettings.json — Production defaults; appsettings.Development.json lowers them
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning",
      "Microsoft.EntityFrameworkCore.Database.Command": "Warning"
    }
  }
}
```

```csharp
// app/Core/Http/Middleware/RequestContextMiddleware.cs — first in the pipeline
public sealed partial class RequestContextMiddleware(RequestDelegate next, ILogger<RequestContextMiddleware> logger)
{
    public const string ErrorReasonKey = "error_reason";   // HttpContext.Items: set by the exception handler, logged here

    [GeneratedRegex("^[A-Za-z0-9._-]{1,64}$")]
    private static partial Regex AllowedRequestId();

    public async Task InvokeAsync(HttpContext context)
    {
        var incoming = context.Request.Headers["X-Request-ID"].ToString();
        var requestId = AllowedRequestId().IsMatch(incoming) ? incoming : Guid.NewGuid().ToString("N");
        context.TraceIdentifier = requestId;
        context.Response.OnStarting(() =>   // not set directly: the exception handler clears the headers before it writes a 500
        {
            context.Response.Headers["X-Request-ID"] = requestId;
            return Task.CompletedTask;
        });

        using var scope = logger.BeginScope(new Dictionary<string, object> { ["request_id"] = requestId });
        var start = Stopwatch.GetTimestamp();
        var status = 500;
        try
        {
            await next(context);
            status = context.Response.StatusCode;
        }
        finally
        {
            // The exception handler replaces the endpoint and keeps the original one on its feature.
            var endpoint = context.Features.Get<IExceptionHandlerFeature>()?.Endpoint ?? context.GetEndpoint();
            var route = (endpoint as RouteEndpoint)?.RoutePattern.RawText ?? "unmatched";
            if (route is not ("/health" or "/ready"))
            {
                var level = status >= 500 ? LogLevel.Error : status >= 400 ? LogLevel.Warning : LogLevel.Information;
                var reason = status >= 400 ? context.Items[ErrorReasonKey] as string : null;
                Log.RequestCompleted(logger, level, context.Request.Method, route, status,
                    Stopwatch.GetElapsedTime(start).TotalMilliseconds, reason);
            }
        }
    }
}

// app.UseMiddleware<RequestContextMiddleware>();  — before UseExceptionHandler, auth, rate limiting.
// UseCors stays where the ASP.NET Core docs put it (after UseRouting, before UseAuthentication); it adds its
// headers in Response.OnStarting, so this middleware, which writes no reply of its own, needn't sit inside it.
```

```csharp
// Event definitions — one static partial class per feature (e.g. Features/Orders/OrderLog.cs)
public static partial class Log
{
    [LoggerMessage(EventId = 1000, EventName = "http.request.completed",   // no Level: the caller passes it
        Message = "http.request.completed {method} {route} {status} {duration_ms} {reason}")]
    public static partial void RequestCompleted(ILogger logger, LogLevel level, string method, string route, int status,
        double duration_ms, string? reason);
}

public static partial class OrderLog
{
    [LoggerMessage(EventId = 2001, EventName = "order.payment.captured", Level = LogLevel.Information,
        Message = "order.payment.captured {order_id} {outcome}")]
    public static partial void PaymentCaptured(ILogger logger, Guid order_id, string outcome);
}
```

- Scopes are ambient (async-local) and shared across every `ILogger` from the same factory, so `request_id` appears on all lines in the request.
- **Don't:** `logger.LogInformation($"Captured {order.Id}")` (interpolation loses the structure — CA2254), or `logger.LogError(ex.Message)`.
- Exceptions are logged once, in the exception handler: `logger.LogError(ex, "error.unhandled {error_type}", ex.GetType().Name)`, with the exception as the first argument.
- The exception handler also sets `context.Items[RequestContextMiddleware.ErrorReasonKey]` to the value from §4: the `error.code`, or for a 422 the field paths and error types. Replies the framework writes itself (401, 403, 404, 429) never reach that handler, so set it where their envelope is rendered (`UseStatusCodePages`, the rate limiter's `OnRejected`).
- If you use the built-in `AddHttpLogging` instead of the middleware's completed event, restrict `LoggingFields` to `RequestMethod | RequestPath | ResponseStatusCode | Duration`. Never headers or bodies.

## 8. Go (Gin)

The stdlib `log/slog`, set up once in `internal/core/logging`. The request-scoped logger travels in `context.Context`, so every layer gets it from the `ctx` it already receives. Usage is `logging.FromContext(ctx).Info("event.name", "field", value)` — **event name first, then key/value pairs** (or `slog.Attr`s).

```go
// internal/core/logging/logging.go
package logging

type ctxKey struct{}

var neverLog = map[string]bool{ // security-topics.md §7 never-log list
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
// internal/core/http/middleware/request_context.go — first in the gateway chain after cors.New(...)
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
        switch route { // the template, e.g. /api/v1/orders/:id — never the raw URL
        case "/health", "/ready":
            return // probes excluded (§1 rule 10)
        case "":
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
- Errors are logged once, in the error-mapper/recovery middleware: `log.Error("error.unhandled", "error_type", fmt.Sprintf("%T", err), "err", err)`. Domain errors that map to 4xx are not logged as errors.
- The error mapper and Recovery also call `c.Set(middleware.ErrorReasonKey, reason)` with the value from §4: the `error.code`, or for a 422 the field paths and error types. `r.NoRoute` reports its 404 through `c.Error` like any other, so it gets one too.
- Use `gin.New()` (not `gin.Default()`) so Gin's own text logger never writes request lines; set `gin.SetMode(gin.ReleaseMode)` outside local.
- sqlc/`database/sql` have no SQL logger by default; if you add one for local debugging, it's DEBUG only and never logs argument values outside local.

## 9. Testing

Each feature's tests assert the events that matter (business state changes, guard rejections, security events), and that a sensitive value never reaches the output.

```python
async def test_saved_event_has_correlation_id(caplog, service):  # pytest-asyncio
    caplog.set_level(logging.INFO)
    await service.create_audit("abc-123", request)
    record = next(r for r in caplog.records if r.getMessage() == "audit.result.saved")
    assert record.correlation_id == "abc-123"

@pytest.fixture
def real_logging(capsys):   # the scrubber sits on our own handler, so configure it and read what it writes
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    configure_logging(level="INFO", log_format="json", service="svc", env="test", version="1.0.0")
    yield lambda: capsys.readouterr().err
    root.handlers[:] = handlers
    root.setLevel(level)

def test_password_is_scrubbed(real_logging):   # not caplog: caplog.text leaves out extra fields, so it can't fail
    logging.getLogger("x").warning("authn.login.failure", extra={"password": "hunter2"})
    line = real_logging()
    assert '"password": "***"' in line and "hunter2" not in line

# Application Insights export (§5): the distro replaced by an in-memory pipeline, so nothing is sent
from opentelemetry.instrumentation.logging.handler import LoggingHandler
from opentelemetry.sdk._logs import LoggerProvider
from opentelemetry.sdk._logs.export import InMemoryLogRecordExporter, SimpleLogRecordProcessor

def test_only_warnings_are_exported_scrubbed(monkeypatch):
    memory, provider = InMemoryLogRecordExporter(), LoggerProvider()
    provider.add_log_record_processor(SimpleLogRecordProcessor(memory))
    monkeypatch.setattr(azure.monitor.opentelemetry, "configure_azure_monitor",
                        lambda **kw: logging.getLogger().addHandler(LoggingHandler(logger_provider=provider)))
    for name in ("OTEL_TRACES_EXPORTER", "OTEL_METRICS_EXPORTER"):
        monkeypatch.delenv(name, raising=False)     # restored after the test
    assert telemetry.setup_telemetry(connection_string="InstrumentationKey=0", service="svc", env="test", version="1.0.0")
    log = logging.getLogger("app.x")
    log.info("http.request.completed", extra={"status": 200})
    log.warning("authn.login.failure", extra={"password": "hunter2"})
    logging.getLogger("azure.monitor.opentelemetry.exporter").warning("upload failed")
    records = [item.log_record for item in memory.get_finished_logs()]
    assert [r.body for r in records] == ["authn.login.failure"]
    assert records[0].attributes["password"] == "***"
    # also: remove the added LoggingHandler afterwards, and assert INSTRUMENTATIONS still covers
    # azure.monitor.opentelemetry._constants._ALL_SUPPORTED_INSTRUMENTED_LIBRARIES
```

```ts
const lines: Record<string, unknown>[] = [];
const testLogger = pino({ messageKey: 'event' }, { write: (s: string) => lines.push(JSON.parse(s)) });
await withLogger(testLogger, () => service.capture(orderId));
expect(lines).toContainEqual(expect.objectContaining({ event: 'order.payment.captured', order_id: orderId }));
```

```csharp
var logger = new FakeLogger<OrderService>();   // Microsoft.Extensions.Diagnostics.Testing
await new OrderService(repo, logger).CaptureAsync(orderId);
var record = logger.Collector.GetSnapshot().Single(r => r.Id.Name == "order.payment.captured");
Assert.Contains(record.StructuredState!, kv => kv.Key == "order_id" && kv.Value == orderId.ToString());
```

```go
var buf bytes.Buffer
ctx := logging.WithLogger(context.Background(), logging.New(testConfig, &buf))
if err := svc.Capture(ctx, orderID); err != nil { t.Fatal(err) }
if !strings.Contains(buf.String(), `"event":"order.payment.captured"`) { t.Errorf("missing event: %s", buf.String()) }
logging.FromContext(ctx).Warn("authn.login.failure", "password", "hunter2")
if strings.Contains(buf.String(), "hunter2") { t.Error("password not scrubbed") }
```

---

## Flags

- `print` / `console.log` / `Console.WriteLine` / `fmt.Println` / the stdlib `log` package, or a feature module configuring handlers, formats or levels
- Values interpolated into the message (`f"..."`, template literals, `$"..."`, `%s` for event data) instead of fields
- Free-text messages instead of `<area>.<noun>.<verb/outcome>` event names; a renamed event with no changelog entry
- camelCase or PascalCase field names (`requestId`, `OrderId`) where snake_case is the house form
- No request-context middleware, it isn't first in the chain after CORS, or an incoming `X-Request-ID` accepted without validating the pattern
- FastAPI `route` logged from `scope["route"].path` (drops `include_router` and outer-router prefixes), or a filled-in path logged instead of the template
- Hono `route` read from `c.req.routePath` (removed in Hono 5, so the field silently disappears)
- ASP.NET Core `X-Request-ID` set directly on the response instead of in `Response.OnStarting` (missing from every 500)
- A 4xx or 5xx `http.request.completed` at INFO when logs are exported at WARNING and up, or a `reason` carrying submitted values
- `extra=` fields silently dropped by a plain text formatter
- FastAPI: an `@app.exception_handler(Exception)`; it never runs behind the request-context middleware, or answers without CORS and `X-Request-ID` when that middleware is missing
- A scrubbing test that asserts on `caplog.text`, which leaves out `extra=` fields and so passes with no scrubber
- Application Insights auto-instrumentation (requests, dependencies, SQL) left on, tracing/metrics disabled only by argument, or the scrub filter missing from the exporter's handler
- A log line inside a request with no `request_id`
- An exception logged as an error *and* re-raised (log-and-throw), or logged anywhere other than the error mapper
- 4xx client errors logged at ERROR
- Request/response bodies, `Authorization`/`Cookie` headers, or URLs with query strings in logs
- Prompt/completion content, API keys or upstream error bodies logged by an adapter
- An outbound call with no `duration_ms`/`status` event, or retries with no WARNING
- `EnableSensitiveDataLogging`, SQLAlchemy `echo=True`, or Drizzle `logger: true` outside local dev
- Format or level hardcoded per environment in code instead of read from config
- No scrubbing filter / `redact` / redaction configured in the logging setup (see also `security-topics.md` §7)
- Per-item logging in a loop or batch instead of one summary event
- Health-check requests in the request log at INFO
- A business state change or security event with no test asserting it's logged
