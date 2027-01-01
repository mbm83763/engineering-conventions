# Backend Stack File: FastAPI (Python)

Only what is specific to this stack: names, gateway, database types, logging
and security code. The rules themselves are in `backend-architecture.md`,
`backend-database.md`, `backend-logging.md` and `security-web-api.md`; load this file
with whichever of them the task needs. The four stack files share the same section
numbers.

## Table of contents
- [1. Structure and gateway](#1-structure-and-gateway)
- [2. Database types](#2-database-types)
- [3. Logging](#3-logging)
- [4. Security code](#4-security-code)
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
app.add_middleware(RequestContextMiddleware)  # backend-fastapi-logging.md §3
app.add_middleware(CORSMiddleware, ...)       # API item 18
app.add_middleware(SecurityHeadersMiddleware)  # §4, A02. Registered last = runs first, so every reply gets them
```

Every middleware is pure ASGI, not `@app.middleware("http")` or `BaseHTTPMiddleware`. One that
answers by itself (auth, rate limit) returns `error_response(...)` (`security-errors-logging.md` §6): an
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
- **Row values stay out of errors.** Create the engine with `create_async_engine(url, hide_parameters=True)`; without it, SQLAlchemy puts the bound parameters (an email, a password hash) into every exception message. The driver's own message can still name the value, as in PostgreSQL's `Key (email)=(…) already exists`, so the `ScrubFilter` (`security-errors-logging.md` §7) drops the messages of database errors, and the repository turns an expected `IntegrityError` into the feature's own exception (`raise EmailTaken() from None`).

## 3. Logging

Feature modules use `logger = logging.getLogger(__name__)` and pass fields in `extra=`, matching the examples in the security files.

```python
# Usage in a feature
logger.info("audit.result.saved", extra={"correlation_id": cid, "framework": fw.version, "overall_score": score})
logger.warning("judge.call.retry", extra={"attempt": attempt, "status": exc.status_code, "duration_ms": ms})
```

- **Don't:** `logger.info(f"saved {cid}")`, or `logger.info("saved %s", cid)` for event data — the value ends up in the message, not a field.
- `logger.exception(...)` appears only in the error mapper, and for unmapped errors in the request-context middleware.
- **The setup** (JSON formatter, request-context middleware, log tests, Application Insights) is in `backend-fastapi-logging.md`. Load it only to create or change that setup.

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
    order = (await self.session.execute(stmt)).scalar_one_or_none()
    if order is not None:
        self.session.expunge(order)  # reads are detached (backend-architecture.md → repository)
    return order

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
                MutableHeaders(scope=message).update(SECURITY_HEADERS)  # defined once, see security-headers-rate-limits.md §4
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

# unsafe — copies whatever the schema lets through; and the row is detached, so nothing is saved
for k, v in body.model_dump().items():
    setattr(order, k, v)

# safe — a typed patch, written by one owner-scoped UPDATE
class OrderPatch(TypedDict, total=False):  # the only columns this path can write
    shipping_address: AddressData | None   # a TypedDict: the shape of the JSON column
    notes: str | None

# service.py
async def update(self, order_id: UUID, body: OrderUpdate, caller: Identity) -> Order:
    patch = cast(OrderPatch, body.model_dump(exclude_unset=True))  # a field the caller left out isn't reset to null
    if patch:  # {} is a valid body, but an UPDATE with no columns is a SQL error
        await self.repo.update_owned(order_id, caller.id, patch)
    order = await self.repo.get_owned(order_id, owner_id=caller.id)
    if order is None:
        raise OrderNotFound(order_id)
    return order

# repository.py
async def update_owned(self, order_id: UUID, owner_id: UUID, patch: OrderPatch) -> None:
    stmt = update(Order).where(Order.id == order_id, Order.owner_id == owner_id).values(**patch)
    await self.session.execute(stmt)
```

### API4 Bounded collections and bodies

FastAPI and uvicorn have no body limit. Add a pure-ASGI middleware just inside request context: refuse a too-large `Content-Length` before reading anything, count streamed bytes for chunked uploads (no `Content-Length`), and answer `413`.

Routes that take files get their own limit through `larger`, a little above the file limit in `security-uploads-parsing.md` §3 because a multipart body is bigger than the file in it. `UploadFile` only reaches the route after Starlette has read the whole body to a temporary file, so this limit is the one that applies while the upload streams in.
```python
@router.get("/orders")
async def list_orders(limit: int = Query(20, ge=1, le=100), cursor: str | None = None): ...

# app/core/http/middleware/body_limit.py
from app.core.http.error_response import error_response   # security-errors-logging.md §6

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

## Flags

- SQLAlchemy: plain `DateTime` on SQL Server, or a naive datetime crossing the repository; legacy `Column()`/`session.query()` in new code; `Enum(...)` without `values_callable`.
- A field assigned on a row that a repository read returned (`order.notes = …`, `setattr`): the row is detached, so the change is lost without an error
- `@app.middleware("http")` or `BaseHTTPMiddleware`; a header middleware that isn't outermost, so a 413, 429 or 500 written by another middleware goes out without its headers
- No handler for Starlette's `HTTPException`: a 404, a 405 and every `raise HTTPException` answer `{"detail": …}` instead of the envelope
- An engine without `hide_parameters=True`; a database error logged with its message
- One body limit for every route while some of them accept files
- An `@app.exception_handler(Exception)`: behind the request-context middleware it never runs, and without that middleware its replies have no CORS headers or `X-Request-ID`
