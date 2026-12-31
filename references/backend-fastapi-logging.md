# FastAPI Logging Setup

The code that sets logging up once per project: the JSON formatter, the request-context middleware,
its tests, and Application Insights. Load it when creating a project, or when changing any of these.
What to log, and at which level, is in `backend-logging.md`.

## Table of contents
- [3. Logging](#3-logging)
- [Flags](#flags)

---

## 3. Logging

Stdlib `logging` + `python-json-logger` for JSON output. How a feature logs is in `backend-fastapi.md` §3.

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

# ScrubFilter: copy the class from security-errors-logging.md §7 into this module, so the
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
# app/core/http/middleware/request_context.py (FastAPI)
import functools, logging, re, time, uuid
from fastapi.routing import iter_route_contexts   # FastAPI 0.137.2 or later
from starlette.datastructures import MutableHeaders
from starlette.routing import compile_path
from app.core.http.error_response import error_response   # security-errors-logging.md §6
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

class RequestContextMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        incoming = next((v.decode("latin-1") for k, v in scope["headers"] if k == b"x-request-id"), "")
        request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
        token = request_id_var.set(request_id)
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        try:
            if scope["type"] == "websocket":   # a socket has no single reply to log: its handler logs its own events
                await self.app(scope, receive, send)
            else:
                await self._http(scope, receive, send, state)
        finally:
            request_id_var.reset(token)

    async def _http(self, scope, receive, send, state) -> None:
        start, ended, status, started = time.perf_counter(), None, 500, False

        async def send_wrapper(message) -> None:
            nonlocal ended, status, started
            if message["type"] == "http.response.start":
                status, started = message["status"], True
                MutableHeaders(scope=message)["X-Request-ID"] = state["request_id"]
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                ended = time.perf_counter()    # background tasks run after this and aren't part of the request

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception as exc:
            # Starlette runs an Exception handler outside every middleware, so its 500 would miss CORS
            # and X-Request-ID: unmapped errors are logged and answered here instead.
            logger.exception("error.unhandled", extra={"route": route_template(scope), "error_type": type(exc).__name__})
            if not started:
                reply = error_response(scope, 500, "internal_error", "Something went wrong.")
                await reply(scope, receive, send_wrapper)
        finally:
            fields = {
                "method": scope["method"],
                "route": route_template(scope),
                "status": status,
                "duration_ms": round(((ended or time.perf_counter()) - start) * 1000, 1),
            }
            if status >= 400:
                fields["reason"] = state.get("error_reason")   # set by error_response
            level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
            if fields["route"] not in PROBES or status >= 400:   # backend-logging.md §1, rule 10
                logger.log(level, "http.request.completed", extra=fields)

# app/gateway.py: Starlette runs the last-registered middleware first (outermost). CORS is
# registered after it, so request context's own 413 and 500 replies still carry CORS headers:
#   app.add_middleware(AuthMiddleware)              # ... the rest of the chain
#   app.add_middleware(RequestContextMiddleware)
#   app.add_middleware(CORSMiddleware, ...)         # backend-architecture.md item 18
#   app.add_middleware(SecurityHeadersMiddleware)   # last = outermost
# See backend-fastapi.md §1 → Middleware order.
```

- **Python on Azure Functions:**
  - The worker already attaches a handler to the root logger that forwards to the host, so `configure_logging` must **not** add a `StreamHandler` there (lines would duplicate). Instead, attach `ContextFilter` and `ScrubFilter` to the existing root handlers.
  - Set levels in `host.json` → `logging.logLevel`.
  - The default pipeline forwards only the message and level, so `extra` fields don't reach Application Insights as custom dimensions. Use `azure-monitor-opentelemetry` (`configure_azure_monitor()`) to keep them, set up as in §3.2: logs only, instrumentations off, filters on its handler.
  - Use the caller's correlation header, or `context.trace_context`, as `request_id`.

### 3.1 Testing logs

```python
async def test_saved_event_has_correlation_id(caplog, service):  # pytest-asyncio
    caplog.set_level(logging.INFO)
    await service.create_audit("abc-123", request)
    record = next(r for r in caplog.records if r.getMessage() == "audit.result.saved")
    assert record.correlation_id == "abc-123"

@pytest.fixture
def restore_root_logger():   # configure_logging replaces the root handlers
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)

def test_password_is_scrubbed(capsys, restore_root_logger):
    # Read what the configured handler writes. caplog.text leaves out extra fields, so a test on it can't fail.
    configure_logging(level="INFO", log_format="json", service="svc", env="test", version="1.0.0")
    logging.getLogger("x").warning("authn.login.failure", extra={"password": "hunter2"})
    line = capsys.readouterr().err
    assert '"password": "***"' in line and "hunter2" not in line

# Application Insights export (§3.2): the distro replaced by an in-memory pipeline, so nothing is sent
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

### 3.2 Application Insights

- **Application Insights** (FastAPI on App Service; the same setup for Functions), in `app/core/telemetry.py`, called after `configure_logging`. Tested with `InMemoryLogRecordExporter` (§3.1).
  - **Logs only, every instrumentation off.** Automatic request and dependency tracing records full URLs: emails in paths, filters in query strings. `http.request.completed` already records the route template.
  - **Set `OTEL_TRACES_EXPORTER=none` and `OTEL_METRICS_EXPORTER=none`.** `azure-monitor-opentelemetry` 1.8.x overwrites the `disable_tracing`/`disable_metrics` arguments with what these say.
  - **Export WARNING and up**, so every 4xx and 5xx reaches it and INFO stays on stdout.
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

## Flags

- FastAPI `route` logged from `scope["route"].path` (drops `include_router` and outer-router prefixes), or a filled-in path logged instead of the template
- `extra=` fields silently dropped by a plain text formatter
- A scrubbing test that asserts on `caplog.text`, which leaves out `extra=` fields and so passes with no scrubber
- Application Insights auto-instrumentation (requests, dependencies, SQL) left on, tracing/metrics disabled only by argument, or the scrub filter missing from the exporter's handler
