# FastAPI Setup: Gateway, Database Types & Security Middleware

What a FastAPI service sets up once. Load it for a new service, or to change one of these parts, with
`backend-setup.md`, which has the rules. The logging setup and the request-context middleware are in
`backend-fastapi-logging.md`, and the error handlers in `security-errors-logging.md` §6. An ordinary
endpoint needs only `backend-fastapi.md`.

## Table of contents
- [1. Gateway](#1-gateway)
- [2. Database](#2-database)
- [3. Security code](#3-security-code)

---

## 1. Gateway

**The middleware order is reversed.** Starlette runs the **last**-registered middleware **first** (outermost). Register the chain bottom-up: route-side middleware first, then `RequestContextMiddleware`, `CORSMiddleware`, and `SecurityHeadersMiddleware` **last**.

```python
# FastAPI gateway — written bottom-up so it executes top-down:
# security headers → CORS → request_context → body limit → auth → rate_limit → idempotency → route
app.add_middleware(IdempotencyMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(AuthMiddleware)
app.add_middleware(BodyLimitMiddleware, larger={"/api/v1/attachments": 6 * 1024 * 1024})  # §3, API4
app.add_middleware(RequestContextMiddleware)  # backend-fastapi-logging.md §3
app.add_middleware(CORSMiddleware, ...)       # backend-setup.md §2
app.add_middleware(SecurityHeadersMiddleware)  # §3, A02. Registered last = runs first, so every reply gets them
```

Every middleware is pure ASGI, not `@app.middleware("http")` or `BaseHTTPMiddleware`. One that
answers by itself (auth, rate limit) returns `error_response(...)` (`security-errors-logging.md` §6): an
exception raised there is outside the error mapper, so it would become a 500.

## 2. Database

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

- **Row values stay out of errors.** Create the engine with `create_async_engine(url, hide_parameters=True)`; without it, SQLAlchemy puts the bound parameters (an email, a password hash) into every exception message. The driver's own message can still name the value, as in PostgreSQL's `Key (email)=(…) already exists`, so the `ScrubFilter` (`security-errors-logging.md` §7) drops the messages of database errors. What the repository does with an expected one is in `backend-fastapi.md` §2.

## 3. Security code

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

### API4 Body limit

FastAPI and uvicorn have no body limit. Add a pure-ASGI middleware just inside request context: refuse a too-large `Content-Length` before reading anything, count streamed bytes for chunked uploads (no `Content-Length`), and answer `413`.

Routes that take files get their own limit through `larger`, a little above the file limit in `security-uploads-parsing.md` §3 because a multipart body is bigger than the file in it. `UploadFile` only reaches the route after Starlette has read the whole body to a temporary file, so this limit is the one that applies while the upload streams in.

```python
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
