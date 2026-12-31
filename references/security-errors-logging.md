# Security: Error Responses, Security Logging & Secrets in Code

Load when setting up or changing the error mapper, the log scrubber or the settings loader, or when
adding an auth, access-control or money event to the log. Log rules that aren't about security are in
`backend-logging.md`.

## Table of contents
- [6. Error Handling](#6-error-handling)
- [7. Security Logging Vocabulary](#7-security-logging-vocabulary)
- [8. Secrets in Code](#8-secrets-in-code)

---

## 6. Error Handling

- **One path for errors:**
  - Feature `exceptions/` define typed errors, each with a stable `code` and a `statusCode`.
  - `error-mapper.ts` renders them through the envelope (API items 5–6).
  - Anything unmapped becomes `500 internal_error` with a generic message. FastAPI answers it in the request-context middleware (`backend-fastapi-logging.md` §3), not in an `Exception` handler: Starlette runs that one outside every middleware, so its reply has no CORS headers or `X-Request-ID`.
- **Public vs internal:** `message` is safe for end users. Full detail (stack trace, upstream response, SQL) goes to the server log only, tied to the request ID.
- **Return the request ID** (`X-Request-ID` header and `meta.requestId`) so support can correlate without exposing internals.
- **Validation errors list field paths and reasons.** Don't echo submitted values, which can reflect sensitive data or XSS payloads. FastAPI/Pydantic v2 include `input` in error details by default, so strip it.
- No enumeration: owned-resource "forbidden" and "not found" render identically (A01). Auth failures are generic (A07).
- **Fail closed** on unexpected errors in security checks (A10).

```python
# app/core/http/envelope.py — the one error shape: handlers and middleware both use it
import re

def error_envelope(code: str, message: str, request_id: str | None, details: list[dict] | None = None) -> dict:
    error = {"code": code, "message": message} | ({"details": details} if details else {})
    return {"data": None, "meta": {"requestId": request_id}, "error": error}

_NAME = re.compile(r"[A-Za-z_]\w{0,63}|\d{1,4}")  # a field name or a list index

def error_reason(code: str, details: list[dict] | None = None) -> str:
    """`reason` for the request log (backend-logging.md §4): a 422's field paths and error types, else
    the code. The caller picks the name of an unknown field or a dict key, so an unknown field is
    logged as `*`, and so is any key that isn't a plain name (an email, a card number)."""
    def field(detail: dict) -> str:
        path = [str(part) if _NAME.fullmatch(str(part)) else "*" for part in detail["loc"]]
        return ".".join([*path[:-1], "*"] if detail["type"] == "extra_forbidden" else path)
    return "; ".join(f"{field(d)}: {d['type']}" for d in details or ())[:300] or code

# app/core/http/error_response.py — FastAPI: every error reply is built here, in handlers and in middleware,
# so each one is an envelope and leaves its `reason` for the request log
from starlette.responses import JSONResponse
from app.core.http.envelope import error_envelope, error_reason

def error_response(scope, status_code: int, code: str, message: str, details: list[dict] | None = None, headers=None) -> JSONResponse:
    state = scope["state"]
    state["error_reason"] = error_reason(code, details)
    return JSONResponse(error_envelope(code, message, state["request_id"], details), status_code=status_code, headers=headers)

# app/core/http/error_mapper.py
from starlette.exceptions import HTTPException as StarletteHTTPException   # also what FastAPI's HTTPException extends

HTTP_ERRORS = {
    400: ("bad_request", "Bad request."), 401: ("unauthenticated", "Authentication required."),
    403: ("forbidden", "Not allowed."), 404: ("not_found", "Not found."),
    405: ("method_not_allowed", "Method not allowed."), 413: ("payload_too_large", "Request body too large."),
    415: ("unsupported_media_type", "Unsupported media type."), 429: ("rate_limited", "Too many requests."),
}

@app.exception_handler(StarletteHTTPException)   # an unknown path, a 405, and anything raised as HTTPException
async def handle_http_exception(request: Request, exc: StarletteHTTPException):
    code, message = HTTP_ERRORS.get(exc.status_code, (f"http_{exc.status_code}", "Request failed."))
    return error_response(request.scope, exc.status_code, code, message, headers=exc.headers)   # not exc.detail: it's free text

@app.exception_handler(AppError)
async def handle_app_error(request: Request, exc: AppError):
    return error_response(request.scope, exc.status_code, exc.code, exc.public_message)

@app.exception_handler(RequestValidationError)
async def handle_validation(request: Request, exc: RequestValidationError):
    details = [{"loc": e["loc"], "type": e["type"], "msg": e["msg"]} for e in exc.errors()]  # no "input"
    return error_response(request.scope, 422, "validation_failed", "Invalid request.", details)
```

**Flags:**
- `str(exc)`, a stack trace, or an upstream error body returned to the client
- Validation errors echoing input values
- Per-route custom error bodies instead of the envelope
- Error codes that change wording release to release (clients can't rely on them)

## 7. Security Logging Vocabulary

Operational logging — request IDs, levels, what each layer logs — is in `backend-logging.md`, and the setup in the stack's file; this section owns the security event names, required fields, and the never-log list it builds on.

Adapted from the OWASP Logging Vocabulary cheat sheet. Use these event names so logs can be searched and alerted on across services. Extend with `<area>.<noun>.<verb/outcome>`.

| Event | Level | When |
|---|---|---|
| `authn.login.success` / `authn.login.failure` | INFO / WARN | Every credential check |
| `authn.mfa.failure` | WARN | Wrong OTP/MFA code |
| `authn.token.invalid` / `authn.token.reuse` | WARN / CRITICAL | Bad signature, expired, or a reused refresh token |
| `authn.account.locked` | WARN | Lockout threshold reached |
| `authz.denied` | WARN | Scope or ownership check failed |
| `session.created` / `session.revoked` | INFO | Login / logout / forced revoke |
| `privilege.changed` | WARN | Role/scope granted or removed |
| `input.validation.failed` | INFO | On sensitive endpoints; on every endpoint when `422`s are rare (`security-headers-rate-limits.md` §5). Route and field names only, never the values |
| `webhook.rejected` | WARN | Signature, timestamp, or replay failure |
| `ratelimit.exceeded` | WARN | Any 429, with the limit that tripped as `reason`. A detect-only limit logs it too, with `outcome=detected` |
| `honeypot.path.hit` / `honeypot.client.blocked` | INFO / WARN | Decoy path requested / repeat hits led to a temporary block (`security-honeypots.md` §12) |
| `honeypot.decoy.used` | CRITICAL | A decoy key, account or record was used (`security-honeypots.md` §12) |
| `upload.rejected` | INFO | Type/size/scan failure |
| `llm.guard.blocked` | WARN | Injection guard or output guard blocked content |
| `agent.tool.denied` | WARN | Tool call rejected by policy (ASI02/ASI03) |
| `agent.handoff` | INFO | Handoff, with a reason code |
| `agent.budget.exhausted` | WARN | Token/iteration/tool-call cap hit (LLM10) |
| `error.unhandled` | ERROR | Anything reaching the 500 handler |

**Fields on every event:** `ts`, `level`, `event`, `request_id` (added automatically by the request-context middleware — never passed by hand, `backend-logging.md` §1), `actor` (pseudonymous ID), `resource` + `resource_id` where applicable, `outcome`, `reason`. Add `source_ip` and `session_id` only where the data policy allows.

**Never log:** passwords, OTPs, tokens, session IDs (log a hash prefix if correlation is needed), full card/account numbers, CVV, national IDs, secrets, or unmasked prompts and model outputs containing personal data. Use the masking rule in the Environment Restrictions (`~/.claude/CLAUDE.md`). Enforce it with a scrubbing filter instead of relying on each call site:

```python
import logging, traceback
from collections.abc import Iterator

SENSITIVE_KEYS = {"password", "otp", "token", "access_token", "refresh_token", "authorization", "card_number", "pan", "cvv", "secret"}

# A database error's message repeats the row it failed on: SQLAlchemy's parameters, PostgreSQL's
# "Key (email)=(…) already exists", SQL Server's "The duplicate key value is (…)".
DATABASE_MODULES = {"sqlalchemy", "asyncpg", "psycopg", "pyodbc", "aioodbc", "sqlite3"}

class RedactedError(Exception):
    """Stands in for an exception whose message can't be logged: same type name, SQLSTATE and stack."""

def _chain(exc: BaseException | None, seen: set[int]) -> Iterator[BaseException]:
    """What caused the exception, the members of an ExceptionGroup, then the exception itself."""
    if exc is None or id(exc) in seen:
        return
    seen.add(id(exc))
    for other in (exc.__cause__, exc.__context__, *getattr(exc, "exceptions", ())):
        yield from _chain(other, seen)
    yield exc

def _redact(errors: list[BaseException]) -> RedactedError | None:
    redacted = None
    for e in errors:   # every link, not only the database's: a wrapper's message often quotes the one below
        sqlstate = getattr(e, "sqlstate", None)
        link = RedactedError(f"{type(e).__module__}.{type(e).__qualname__}" + (f" (SQLSTATE {sqlstate})" if sqlstate else ""))
        link.__cause__, redacted = redacted, link.with_traceback(e.__traceback__)
    return redacted

class ScrubFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        for key in SENSITIVE_KEYS & record.__dict__.keys():
            setattr(record, key, "***")
        errors = list(_chain(record.exc_info[1], set())) if record.exc_info else []
        if any(type(e).__module__.split(".")[0] in DATABASE_MODULES for e in errors):
            redacted = _redact(errors)
            record.exc_info, record.exc_text = (RedactedError, redacted, redacted.__traceback__), None
        return True
```

**Flags:**
- Ad-hoc event names for security events instead of the vocabulary
- A security event logged without `request_id`
- No scrubbing filter or processor configured on the root logger/pipeline
- A database exception logged with its message or bound parameters

## 8. Secrets in Code

The Environment Restrictions in `~/.claude/CLAUDE.md` govern handling secrets as an
agent. This section covers how code itself handles them.

- **One loader:** `app/core/secrets.ts` (or `core/settings.py`, or `IOptions<T>` binding) is the only place secrets are read. Features receive them by injection.
- **Fail fast at startup** when a required secret is missing, with an error naming the *variable*, never its value.
- **Make accidental printing hard:**
  - Pydantic: `SecretStr`, whose `repr` masks the value. Call `.get_secret_value()` only at the point of use.
  - .NET: options classes without a revealing `ToString()`.
  - Node: never log `process.env` or whole config objects.
- **Local dev:** `.env` (gitignored) or .NET user-secrets. Shared and production environments use a secrets manager or workload identity, never a committed file.
- **Rotation-ready:** secrets can be changed without a code change. Support two valid signing keys during rotation (a `kid` header for JWTs, dual webhook secrets).
- Run `gitleaks` (or an equivalent) as a pre-commit hook and in CI.

```python
class Settings(BaseSettings):
    db_password: SecretStr
    webhook_secret: SecretStr

settings = Settings()                  # raises naming the missing field
logger.info("settings loaded: %r", settings)  # SecretStr fields render as '**********'
```

**Flags:**
- A secret read directly from `os.environ`/`process.env` deep inside a feature
- A config object logged or returned in a debug endpoint
- A secret in a test fixture, sample config, or Dockerfile `ENV`
- No way to run two keys at once during rotation
- A committed value that looks like a secret, even if it might be a decoy: treat it as real until the user confirms otherwise (`security-honeypots.md` §12)
