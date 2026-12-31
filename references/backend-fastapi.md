# Backend Stack File: FastAPI (Python)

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

| Concern | FastAPI (Python) |
|---|---|
| File extension | `.py` |
| Root folders | `app/` |
| `model` file | SQLAlchemy model or SQLModel class |
| `schema/` | Pydantic models |
| `repository` file | SQLAlchemy session queries |
| Migrations | Alembic |
| Dependency injection | FastAPI's `Depends()` |
| Exceptions | Classes extending a base exception |
| `manager` naming convention | `manager.py` |
| `repository.proxy` naming | `repository_proxy.py` |
| `state-machine` naming | `state_machine.py` |
| Middleware order | **Reversed**: Starlette runs the **last**-registered middleware **first** (outermost). Register the chain bottom-up: route-side middleware first, then `RequestContextMiddleware`, `CORSMiddleware`, and `SecurityHeadersMiddleware` **last** |
| Tests | `tests/<feature_name>/test_*.py`, pytest |
| Hosting variant | **Azure Functions** instead of FastAPI → `backend-function-apps.md` |

```python
# FastAPI gateway — written bottom-up so it executes top-down:
# security headers → CORS → request_context → body limit → auth → rate_limit → idempotency → route
app.add_middleware(IdempotencyMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(AuthMiddleware)
app.add_middleware(BodyLimitMiddleware, larger={"/api/v1/attachments": 6 * 1024 * 1024})  # §4, API4
app.add_middleware(RequestContextMiddleware)  # §3
app.add_middleware(CORSMiddleware, ...)       # API item 18
app.add_middleware(SecurityHeadersMiddleware)  # §4, A02. Registered last = runs first, so every reply gets them
```

Every middleware is pure ASGI, not `@app.middleware("http")` or `BaseHTTPMiddleware`. One that
answers by itself (auth, rate limit) returns `error_response(...)` (`security-topics.md` §6): an
exception raised there is outside the error mapper, so it would become a 500.

## 2. Database types

The SQLAlchemy side of the type table in `backend-database.md` §3:

| Kind | SQLAlchemy |
|---|---|
| Timestamp (always UTC) | `UtcDateTime` decorator (below) — never plain `DateTime` on SQL Server |
| Text | `String(n)` / `Unicode(n)` |
| Money / exact amounts | `Numeric(19, 4)` → `Decimal` |
| Boolean | `Boolean` |
| Enum / status | `Enum(StrEnum, native_enum=False, values_callable=...)` (below) |
| UUID | `Uuid` |
| JSON | `JSON` |

**SQLAlchemy (2.0 style only).** Models use `DeclarativeBase` +
`Mapped[T]` + `mapped_column()`; queries use `select()` with
`session.scalars()` / `session.execute()`. Legacy `Column()` attributes
and `session.query()` are typed `Any`, so mypy strict checks nothing that
flows through them.

- **Timestamps:** on SQL Server, `DateTime()` creates the legacy `DATETIME` and `DateTime(timezone=True)` creates `DATETIMEOFFSET`, and neither is the house `DATETIME2(3)`. `DATETIME2` reads back as a *naive* datetime. Use one decorator for every timestamp column:

  ```python
  # app/core/db_types.py
  from datetime import UTC, datetime
  from typing import Any

  from sqlalchemy import DateTime, Dialect
  from sqlalchemy.dialects import mssql
  from sqlalchemy.types import TypeDecorator, TypeEngine

  class UtcDateTime(TypeDecorator[datetime]):
      """DATETIME2(3) on SQL Server, timestamptz elsewhere; always aware UTC in Python."""

      impl = DateTime
      cache_ok = True

      def load_dialect_impl(self, dialect: Dialect) -> TypeEngine[Any]:
          if dialect.name == "mssql":
              # SQLAlchemy's mssql types are unannotated, hence the one ignore
              return dialect.type_descriptor(mssql.DATETIME2(precision=3))  # type: ignore[no-untyped-call]
          return dialect.type_descriptor(DateTime(timezone=True))

      def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
          if value is None:
              return None
          if value.tzinfo is None:
              raise ValueError("naive datetime: pass an aware UTC value")
          value = value.astimezone(UTC)
          return value.replace(tzinfo=None) if dialect.name == "mssql" else value

      def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
          if value is None:
              return None
          return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
  ```

- **Enums:** `Enum(OrderStatus)` stores the member **name** (`PAID`), not its value (`paid`). The house form stores the value, adds the CHECK, and gives it its house name:

  ```python
  status: Mapped[OrderStatus] = mapped_column(
      Enum(OrderStatus, native_enum=False, length=32, create_constraint=True,
           validate_strings=True, values_callable=lambda e: [m.value for m in e],
           name="CK_order_status"),
  )
  ```

- **Raw SQL** (`text()`) returns untyped rows. Map each row into the read DTO inside the repository (`OrderSummary(**row._mapping)` into a Pydantic model or dataclass), never return the `Row`.
- **Row values stay out of errors.** Create the engine with `create_async_engine(url, hide_parameters=True)`; without it, SQLAlchemy puts the bound parameters (an email, a password hash) into every exception message. The driver's own message can still name the value, as in PostgreSQL's `Key (email)=(…) already exists`, so the `ScrubFilter` (`security-topics.md` §7) drops the messages of database errors, and the repository turns an expected `IntegrityError` into the feature's own exception (`raise EmailTaken() from None`).

## 3. Logging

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
# app/core/http/middleware/request_context.py (FastAPI)
import functools, logging, re, time, uuid
from fastapi.routing import iter_route_contexts   # FastAPI 0.137.2 or later
from starlette.datastructures import MutableHeaders
from starlette.routing import compile_path
from app.core.http.error_response import error_response   # security-topics.md §6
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
# See §1 → Middleware order.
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

## 4. Security code

The rules and Flags for each ID are in `security-web-api.md`.

### A01 Broken access control

```python
# unsafe — fetch by ID alone; any authenticated caller reads any order
@router.get("/orders/{order_id}")
async def get_order(order_id: UUID, repo: OrderRepository = Depends()):
    return await repo.get(order_id)

# safe — scope required, identity from the auth dependency, owner-scoped query
router = APIRouter(dependencies=[Depends(current_identity)])  # deny by default for the whole router

@router.get("/orders/{order_id}", response_model=Envelope[OrderResponse])
async def get_order(
    order_id: UUID,
    caller: Identity = Security(current_identity, scopes=["orders:read"]),
    manager: OrderManager = Depends(),
):
    return envelope(await manager.get(order_id, caller=caller))

# repository.py
async def get_owned(self, order_id: UUID, owner_id: UUID) -> Order | None:
    stmt = select(Order).where(Order.id == order_id, Order.owner_id == owner_id)
    return (await self.session.execute(stmt)).scalar_one_or_none()

# manager.py — None means "not found", whether it doesn't exist or isn't yours
order = await self.repo.get_owned(order_id, owner_id=caller.id)
if order is None:
    raise OrderNotFound(order_id)  # statusCode 404
```

### A02 Misconfiguration

```python
# FastAPI — docs only in local
is_local = settings.env == "local"
app = FastAPI(
    debug=is_local,
    docs_url="/docs" if is_local else None,
    redoc_url=None,
    openapi_url="/openapi.json" if is_local else None,
)

# app/core/http/middleware/security_headers.py — registered last, so it is outermost (§1): a header
# middleware further in misses the replies that other middleware write themselves (413, 429, 500).
from starlette.datastructures import MutableHeaders

class SecurityHeadersMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        async def with_headers(message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(SECURITY_HEADERS)  # defined once, see security-topics.md §4
            await send(message)
        await self.app(scope, receive, with_headers)
```

### A05 SQL injection

```python
# FastAPI / SQLAlchemy
# unsafe
await session.execute(text(f"SELECT * FROM cards WHERE customer_id = '{customer_id}'"))
# safe
await session.execute(text("SELECT * FROM cards WHERE customer_id = :cid"), {"cid": customer_id})
stmt = select(Card).where(Card.customer_id == customer_id)

# LIKE with escaping
stmt = select(Customer).where(Customer.name.contains(q, autoescape=True))

# dynamic sort — allow-list, not interpolation
class OrderSort(StrEnum):
    created_at = "created_at"
    total = "total"
SORT_COLUMNS = {OrderSort.created_at: Order.created_at, OrderSort.total: Order.total}
stmt = stmt.order_by(SORT_COLUMNS[params.sort].desc() if params.desc else SORT_COLUMNS[params.sort])
```

### A07 JWT validation

```python
# PyJWT
# unsafe
claims = jwt.decode(token, options={"verify_signature": False})
claims = jwt.decode(token, key)  # algorithms not pinned
# safe
claims = jwt.decode(
    token, key,
    algorithms=settings.jwt_algorithms,  # allow-list from config, e.g. ["RS256"]
    audience=settings.jwt_audience,
    issuer=settings.jwt_issuer,
    leeway=30,
    options={"require": ["exp", "iat", "sub", "aud", "iss"]},
)
```

### API3 Mass assignment

```python
# Pydantic — one schema per operation, unknown fields rejected
class OrderUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shipping_address: Address | None = None
    notes: str | None = Field(default=None, max_length=500)
    # no status, owner_id, total — those change only through their own flows

# unsafe
for k, v in body.model_dump().items():
    setattr(order, k, v)
# safe
order.apply_update(body)  # explicit field-by-field mapping
```

### API4 Bounded collections and bodies

FastAPI and uvicorn have no body limit. Add a pure-ASGI middleware just inside request context: refuse a too-large `Content-Length` before reading anything, count streamed bytes for chunked uploads (no `Content-Length`), and answer `413`.

Routes that take files get their own limit through `larger`, a little above the file limit in `security-topics.md` §3 because a multipart body is bigger than the file in it. `UploadFile` only reaches the route after Starlette has read the whole body to a temporary file, so this limit is the one that applies while the upload streams in.
```python
@router.get("/orders")
async def list_orders(limit: int = Query(20, ge=1, le=100), cursor: str | None = None): ...

# app/core/http/middleware/body_limit.py
from app.core.http.error_response import error_response   # security-topics.md §6

class BodyTooLarge(Exception):
    """Stops the app from reading on; the middleware answers for it."""

class BodyLimitMiddleware:
    """`larger` maps a path prefix to its own limit."""
    def __init__(self, app, max_bytes: int = 1024 * 1024, larger: dict[str, int] | None = None) -> None:
        self.app, self.max_bytes, self.larger = app, max_bytes, larger or {}

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = next((n for prefix, n in self.larger.items() if scope["path"].startswith(prefix)), self.max_bytes)

        async def refuse() -> None:
            reply = error_response(scope, 413, "payload_too_large", "Request body too large.")
            await reply(scope, receive, send)

        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            return await refuse()
        received, exceeded, started = 0, False, False

        async def counted():
            nonlocal received, exceeded
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                exceeded = True
                raise BodyTooLarge()
            return message

        async def guarded(message) -> None:
            nonlocal started
            if exceeded and not started:
                return   # whatever the app made of the failed read (a 400, a 500): the 413 below replaces it
            started = True
            await send(message)

        try:
            await self.app(scope, counted, guarded)
        except Exception:
            if not exceeded or started:
                raise
        if exceeded and not started:
            await refuse()
```

---

## Flags

- SQLAlchemy: plain `DateTime` on SQL Server, or a naive datetime crossing the repository; legacy `Column()`/`session.query()` in new code; `Enum(...)` without `values_callable`.
- FastAPI `route` logged from `scope["route"].path` (drops `include_router` and outer-router prefixes), or a filled-in path logged instead of the template
- `@app.middleware("http")` or `BaseHTTPMiddleware`; a header middleware that isn't outermost, so a 413, 429 or 500 written by another middleware goes out without its headers
- No handler for Starlette's `HTTPException`: a 404, a 405 and every `raise HTTPException` answer `{"detail": …}` instead of the envelope
- An engine without `hide_parameters=True`; a database error logged with its message
- One body limit for every route while some of them accept files
- An `@app.exception_handler(Exception)`: behind the request-context middleware it never runs, and without that middleware its replies have no CORS headers or `X-Request-ID`
- `extra=` fields silently dropped by a plain text formatter
- A scrubbing test that asserts on `caplog.text`, which leaves out `extra=` fields and so passes with no scrubber
- Application Insights auto-instrumentation (requests, dependencies, SQL) left on, tracing/metrics disabled only by argument, or the scrub filter missing from the exporter's handler
