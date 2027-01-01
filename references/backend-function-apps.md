# Backend: Azure Functions (Python)

How the backend conventions apply when a Python API runs as an **Azure
Functions app** (Python v2 programming model, HTTP triggers) instead of
FastAPI. The feature folder, layers, patterns, envelope, error mapper and
tests from `backend-architecture.md` stay exactly the same; this file covers
only what the Functions host changes. The Python code it shares with FastAPI
(database types, logging, security samples) is in `backend-fastapi.md` and, for what
is set up once, `backend-fastapi-setup.md` §2–3; logging
on Functions is in `backend-fastapi-logging.md` §3 ("Python on Azure Functions").

## Table of contents
1. [When to choose Functions](#1-when-to-choose-functions)
2. [Folder structure](#2-folder-structure)
3. [What maps to what](#3-what-maps-to-what)
4. [Route, dependencies and decorators](#4-route-dependencies-and-decorators)
5. [Auth](#5-auth)
6. [Host, runtime and config](#6-host-runtime-and-config)
7. [Testing](#7-testing)
- [Flags](#flags)

---

## 1. When to choose Functions

- **Functions fit:** a few endpoints, event- or queue-driven work, bursty or low traffic, or a service that sits behind another backend.
- **FastAPI fits:** many endpoints, a browser-facing API that needs CORS, cookies and sessions, OpenAPI docs, or a rich middleware chain.

Pick one per service. Don't mix FastAPI (ASGI) inside a Functions app to get
middleware back — if the service needs a middleware chain, it's a FastAPI
service.

## 2. Folder structure

```
function_app.py                      # the gateway: the FunctionApp and one trigger per route, nothing else
host.json                            # host config: logging levels, timeouts, extension bundle
local.settings.json                  # local-only settings — gitignored (tooling-and-config.md §6)
local.settings.example.json          # committed: every key, no secret values
requirements.txt / requirements-dev.txt
app/
├── api/v1/<feature_name>/           # identical to backend-architecture.md, plus:
│   ├── route.py                     # parse HttpRequest → schema → manager → envelope HttpResponse
│   ├── dependencies.py              # cached factories that build the manager graph (replaces Depends())
│   └── ...                          # manager, service, repository(_proxy), model, schema/, responses/, exceptions/, adapters/
└── core/
    ├── config.py                    # pydantic-settings, get_settings() cached
    ├── db.py                        # one async engine/session factory per worker
    ├── logging.py                   # backend-fastapi-logging.md §3 (attach filters to the host's handlers)
    └── http/
        ├── envelope.py              # json_response(Envelope, status, headers)
        ├── error_mapper.py          # to_error_response(exc) — the one place exceptions become responses
        └── decorators.py            # cross-cutting concerns as route decorators (§4)
tests/<feature_name>/ ...            # backend-architecture.md → Testing structure
```

## 3. What maps to what

| FastAPI convention | Azure Functions equivalent |
|---|---|
| `app/gateway.py` + middleware chain | `function_app.py` registers triggers; cross-cutting concerns are **decorators** on the route function, applied in the gateway order (request context → auth → rate limit → idempotency → route). CORS, where needed, is the Function App's platform setting, so it is already outside them |
| `@router.post(...)` in `route.py` | `@app.route(route="v1/<resource>", methods=[...])` in `function_app.py`, delegating to `route.py` in one line |
| `Depends()` | `dependencies.py` factories with `@lru_cache(maxsize=1)` — one instance per worker process, built lazily on first request |
| Request parsing / validation | `req.get_json()` → `Schema.model_validate(body)` inside the route; invalid JSON → 400 envelope; `ValidationError` → 422 via the error mapper |
| `@app.exception_handler` | One `try/except Exception` in each route that hands every error to `error_mapper.to_error_response(exc)` |
| `response_model=Envelope[...]` | `json_response(Envelope(data=...), status)` with the DTO from `responses/` |
| Auth middleware | Function keys at the host, plus an auth decorator for user identity (§5) |
| Rate limiting | Not in the app: put Azure API Management or Front Door in front for per-client limits, or document the gap (`security-headers-rate-limits.md` §5) |
| Async jobs (`commands/` + `jobs.py`) | A queue trigger (`@app.queue_trigger`) or Durable Functions — not an HTTP trigger polling itself |
| Uvicorn / `uvicorn.access` logs | The Functions host and Application Insights; app logs go through the host's handlers (`backend-fastapi-logging.md` §3) |

## 4. Route, dependencies and decorators

```python
# function_app.py — the gateway; triggers only, one line each
app = func.FunctionApp(http_auth_level=func.AuthLevel.FUNCTION)

@app.route(route="v1/audits", methods=["POST"])
async def audits_trigger(req: func.HttpRequest) -> func.HttpResponse:
    return await create_audit(req)
```

```python
# app/api/v1/<feature>/route.py — HTTP only; the manager factory is a parameter so tests can swap it
@with_request_context("/api/v1/audits")   # the full template, the same path as in function_app.py
async def create_audit(
    req: func.HttpRequest,
    manager_factory: Callable[[], AuditManager] = get_audit_manager,
) -> func.HttpResponse:
    try:
        body = req.get_json()
    except ValueError:
        return json_response(Envelope(error=ErrorBody(code="invalid_json", message="Request body must be a JSON object.")), 400)
    try:
        request = AuditCreateRequest.model_validate(body)
        result, created = await manager_factory().create_audit(request)
    except Exception as exc:  # noqa: BLE001 — the one place errors become HTTP responses
        return to_error_response(exc)
    return json_response(Envelope(data=AuditResponse.from_domain(result).model_dump(mode="json")), 201 if created else 200)
```

```python
# app/api/v1/<feature>/dependencies.py — replaces Depends(); built once per worker
@lru_cache(maxsize=1)
def get_audit_manager() -> AuditManager:
    settings = get_settings()
    service = AuditService(
        repository=CachedAuditRepository(SqlAuditRepository(get_session_factory()), ttl_seconds=settings.framework_cache_seconds),
        judge=LlmJudge(build_model()),
    )
    return AuditManager(service, guards=[CorrelationIdGuard()])
```

```python
# app/core/http/decorators.py — one behaviour per decorator (Decorator pattern, like middleware)
import functools, json, logging, re, time, uuid
from collections.abc import Awaitable, Callable
import azure.functions as func
from app.core.http.envelope import error_reason   # security-errors-logging.md §6
from app.core.logging import request_id_var

REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
PROBES = {"/health", "/ready"}
Route = Callable[..., Awaitable[func.HttpResponse]]
logger = logging.getLogger(__name__)

def _reason(response: func.HttpResponse) -> str | None:
    try:
        error = json.loads(response.get_body())["error"]
        return error_reason(error["code"], error.get("details"))
    except (ValueError, KeyError, TypeError):   # a reply that isn't the envelope
        return None

def with_request_context(template: str) -> Callable[[Route], Route]:
    """`template` is the route's full template, e.g. /api/v1/audits/{audit_id}, never the filled-in path."""
    def decorate(route: Route) -> Route:
        @functools.wraps(route)
        async def wrapper(req: func.HttpRequest, *args, **kwargs) -> func.HttpResponse:
            incoming = req.headers.get("x-request-id", "")
            request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
            token = request_id_var.set(request_id)
            start, status, reason = time.perf_counter(), 500, "internal_error"   # stays so if the route raises
            try:
                response = await route(req, *args, **kwargs)
                status, reason = response.status_code, _reason(response)
                response.headers["X-Request-ID"] = request_id
                return response
            finally:
                fields = {"method": req.method, "route": template, "status": status,
                          "duration_ms": round((time.perf_counter() - start) * 1000, 1)}
                if status >= 400:
                    fields["reason"] = reason
                level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
                if template not in PROBES or status >= 400:   # backend-logging.md §1, rule 10
                    logger.log(level, "http.request.completed", extra=fields)
                request_id_var.reset(token)
        return wrapper
    return decorate
```

- **Decorator order:** decorators apply bottom-up, so the one **closest to `def`** runs **last**. Stack them so they read in gateway order: `@with_request_context(...)` on top, then `@require_identity`, then the rest.
- **Long-lived clients** (DB engine, HTTP clients, the model client) are created once in a cached factory and reused across invocations. Never construct one per request.
- **Module import stays light.** `function_app.py` imports routes only. Heavy setup (DB engine, SDK clients, key loading) happens lazily in the factories, so cold starts and failed imports don't take the whole app down.
- **No blocking calls in `async def` triggers.** Use async drivers (`aioodbc`, `httpx.AsyncClient`), or run sync SDKs in `asyncio.to_thread`.

## 5. Auth

- **A function key authenticates the caller, not a user.** `AuthLevel.FUNCTION` proves the caller holds a key. Use it for service-to-service calls where the calling service is the only client. Keys are secrets: they live in the caller's secret store, never in code, logs, or URLs that get logged (Environment Restrictions in `~/.claude/CLAUDE.md`).
- **User identity** (anything acting on behalf of a person) needs real authentication: Entra ID via App Service Authentication (read the validated `x-ms-client-principal` header only when the platform sets it), or JWT validation in a `@require_identity` decorator using the rules in `security-auth-crypto.md` A07.
- `AuthLevel.ANONYMOUS` only with a comment saying why the trigger is public (A01, deny by default).
- Scope and ownership checks stay in `manager.py`'s guard chain, exactly as in FastAPI.

## 6. Host, runtime and config

| Concern | Convention |
|---|---|
| `host.json` | Set `functionTimeout` explicitly (no unbounded runs). Log levels go under `logging.logLevel`. Keep Application Insights sampling **off for `Request`** so every request is recorded, and never sample errors. Extension bundle pinned to a major range (`[4.*, 5.0.0)`) |
| Settings | `local.settings.json` `Values` locally (gitignored), App Settings / Key Vault references in Azure. Read only through `app/core/config.py` (`tooling-and-config.md` §6) — never `os.environ` in a feature |
| Environment switch | One `ENVIRONMENT` setting with a closed set of values, exposed as helpers (`settings.is_prod`). Never compare strings at call sites |
| Python version | The same minor version locally (`.python-version`) and in the Function App runtime setting |
| Local run | `func start` against **local** dependencies only. A `localhost` database must actually be local, not a tunnel (Environment Restrictions) |
| Deploy | Done by the user or CI, never by this agent (Environment Restrictions: no cloud changes) |

## 7. Testing

- Call the route function **directly** — no host and no `func start`. Build the request with `func.HttpRequest(method=..., url=..., headers=..., body=json.dumps(...).encode())`, and pass a fake `manager_factory`.
- Unit tests build the service and manager with fakes from `tests/fakes/`, as in FastAPI.
- `dependencies.py` factories are `lru_cache`d, so tests that touch the real factory call `get_audit_manager.cache_clear()` (and `get_settings.cache_clear()`) in a fixture.
- Decorators get their own tests: a request ID is generated when missing and echoed when valid, an invalid incoming ID is replaced, and `http.request.completed` is logged at INFO on success, WARNING on a 4xx and ERROR on a 5xx, the last two with a `reason`.

```python
async def test_create_audit_returns_201(fake_manager):
    req = func.HttpRequest(method="POST", url="/api/v1/audits",
                           headers={"X-Correlation-Id": "abc-123"}, body=json.dumps(VALID_BODY).encode())
    resp = await create_audit(req, manager_factory=lambda: fake_manager)
    assert resp.status_code == 201
    assert json.loads(resp.get_body())["data"]["correlation_id"] == "abc-123"
```

---

## Flags

- Logic in `function_app.py` beyond registering triggers and delegating to `route.py`
- A route that builds its own dependencies inline instead of taking a cached factory (untestable, rebuilt per request)
- An exception path that returns a response without going through `error_mapper`
- Cross-cutting behaviour (request IDs, auth, timing) copied into each route instead of a decorator
- `http.request.completed` always logged at INFO, with no `reason` on a 4xx or 5xx, or with the function's name instead of the route template
- A function key treated as user identity, or keys in code, logs, or committed settings
- `AuthLevel.ANONYMOUS` with no comment explaining why
- An SDK client, DB engine or HTTP client constructed per invocation
- Blocking I/O in an `async def` trigger
- `os.environ` read inside a feature, or `local.settings.json` committed
- No `functionTimeout` in `host.json`, or sampling that can drop requests or errors
- FastAPI/ASGI mounted inside a Functions app to get middleware back
- Tests that need `func start` or a running host to exercise a route
