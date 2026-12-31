# Security: Cheat-Sheet Topics

Deeper conventions for recurring security mechanisms, condensed from the
OWASP Cheat Sheet Series and adapted to the house stacks. The Top 10
categories in `security-web-api.md` point here for detail. Entry point and
consolidated checklist: `security-owasp.md`.

## Table of contents
1. [Password Storage](#1-password-storage)
2. [Sessions & Tokens](#2-sessions--tokens)
3. [File Uploads](#3-file-uploads)
4. [Security Headers & CSP](#4-security-headers--csp)
5. [Rate Limiting Design](#5-rate-limiting-design)
6. [Error Handling](#6-error-handling)
7. [Security Logging Vocabulary](#7-security-logging-vocabulary)
8. [Secrets in Code](#8-secrets-in-code)
9. [Frontend (React/Vite)](#9-frontend-reactvite)
10. [Untrusted Parsing (XML/XXE, Archives, Spreadsheets)](#10-untrusted-parsing-xmlxxe-archives-spreadsheets)
11. [Post-Quantum Readiness & Crypto-Agility](#11-post-quantum-readiness--crypto-agility)
12. [Honeypots & Decoys](#12-honeypots--decoys)

---

## 1. Password Storage

- **Algorithm:** Argon2id. If unavailable, use bcrypt (cost ≥ 10) or PBKDF2-HMAC-SHA512 (≥ 210,000 iterations). OWASP's floor for Argon2id is `m=19 MiB, t=2, p=1`; library defaults at or above that are fine.
- **Policy (NIST SP 800-63B):**
  - Minimum length 15 when the password is the only factor, 8 when MFA is enforced. Accept at least 64 characters.
  - No composition rules and no forced periodic rotation.
  - Reject passwords found in breached-password lists.
- **bcrypt truncates at 72 bytes.** With bcrypt, cap input length explicitly. Don't pre-hash with a raw digest, because NUL bytes break it.
- **Rehash on login** when parameters have been raised (`needs_rehash`).
- **Equalize timing:** for an unknown username, still run a verify against a dummy hash, so response time doesn't reveal account existence.

```python
# argon2-cffi — PasswordHasher defaults to argon2id (RFC 9106 low-memory profile)
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

ph = PasswordHasher()
DUMMY_HASH = ph.hash("dummy-password-for-timing")

def verify_login(user: User | None, password: str) -> User:
    try:
        ph.verify(user.password_hash if user else DUMMY_HASH, password)
    except VerifyMismatchError:
        raise InvalidCredentials()
    if user is None:
        raise InvalidCredentials()
    if ph.check_needs_rehash(user.password_hash):
        user.password_hash = ph.hash(password)
    return user
```
```ts
// @node-rs/argon2 — argon2id by default
import { hash, verify } from '@node-rs/argon2';
const stored = await hash(password);
const ok = await verify(stored, candidate);
```
```csharp
// ASP.NET Core Identity — PBKDF2-HMAC-SHA512; raise the iteration count to the OWASP floor
builder.Services.Configure<PasswordHasherOptions>(o => o.IterationCount = 210_000);
var result = hasher.VerifyHashedPassword(user, user.PasswordHash, candidate);
// PasswordVerificationResult.SuccessRehashNeeded → rehash and save
```
```go
// Go — golang.org/x/crypto/argon2 has no PHC string format; alexedwards/argon2id wraps it with one.
// Its DefaultParams (64 MiB, t=1) clear the OWASP floor; this is the low-memory floor profile.
params := &argon2id.Params{Memory: 19 * 1024, Iterations: 2, Parallelism: 1, SaltLength: 16, KeyLength: 32}
stored, err := argon2id.CreateHash(password, params)
match, storedParams, err := argon2id.CheckHash(candidate, user.PasswordHash) // constant-time compare
// rehash when storedParams is weaker than params; verify against a dummy hash for unknown users
```

**Flags:**
- MD5/SHA-*/unsalted hashing, or reversible encryption of passwords
- Composition rules or forced rotation instead of length + breached-list checks
- bcrypt with no input length cap
- Unknown-user path that returns faster than wrong-password

---

## 2. Sessions & Tokens

**Choosing:**
- First-party web app (SPA + own API, same site): **server-side sessions**, with an opaque ID in an `HttpOnly` cookie.
- Third-party, mobile, or service-to-service clients: short-lived **JWT access tokens** plus rotating refresh tokens.

**Cookies:**
```
Set-Cookie: __Host-session=<opaque>; Path=/; Secure; HttpOnly; SameSite=Lax
```
- The `__Host-` prefix forces `Secure`, `Path=/`, and no `Domain`, so a sibling subdomain can't overwrite it.
- Use `SameSite=Strict` where cross-site navigation into a logged-in state isn't needed. With cookie auth, CSRF protection is still required (§9).

**Lifetimes (starting defaults; financial apps sit at the strict end):**

| Item | Default |
|---|---|
| Session idle timeout | 15 min (financial) – 30 min |
| Session absolute timeout | 8–12 h |
| JWT access token | ≤ 15 min |
| Refresh token | ≤ 7–30 days, rotating, revocable |
| Re-authentication | Required for sensitive changes (password, MFA, contact details, payee) even within a valid session |

**Lifecycle rules:**
- Issue a new session ID on login and on any privilege change (session fixation).
- On logout, password change, MFA change, or admin lockout, invalidate **server-side**, including all refresh tokens for that user.
- **Refresh rotation with reuse detection:** each refresh issues a new refresh token in the same *family* and marks the old one used. If a used token comes back, someone copied it, so revoke the whole family.
- If JWT access tokens need instant revocation, keep a `jti` denylist until `exp`. Otherwise keep them short enough not to need one.

```python
async def refresh(presented: str) -> TokenPair:
    row = await tokens.get_by_hash(sha256(presented))
    if row is None or row.expires_at < now():
        raise InvalidToken()
    # One statement checks and marks it: UPDATE refresh_token SET used_at = :now WHERE id = :id AND used_at IS NULL.
    # Reading used_at first and writing it after lets two requests at the same moment both get a pair.
    if not await tokens.mark_used(row.id):           # no row updated: used before → theft signal
        await tokens.revoke_family(row.family_id)
        log_security("authn.token.reuse", family_id=row.family_id)
        raise InvalidToken()
    return await issue_pair(user_id=row.user_id, family_id=row.family_id)
```

`revoke_family` commits on its own: the `InvalidToken` raised after it would roll back a revocation in the request's transaction. Because a second use always revokes, a client must send one refresh at a time and share the result (`frontend-data-layer.md` §3, `mobile-flutter.md` §3); two tabs share it through a `navigator.locks` lock.

**Flags:**
- Session ID not rotated on login
- Logout that only clears the client and leaves the server session or refresh token valid
- Long-lived access tokens (hours or days) with no revocation path
- Refresh tokens that don't rotate, or are stored in plaintext
- A refresh token's used mark read and written in two statements, or the family's revocation rolled back with the failed request
- Missing `__Host-`/`Secure`/`HttpOnly`/`SameSite` on the session cookie

---

## 3. File Uploads

- **Allow-list types** by extension **and** content (magic bytes). Never trust the client's `Content-Type` or filename.
- **Enforce size limits while streaming**, not after buffering the whole file. The server-level body limit (`security-web-api.md` API4) does that: give the upload route its own limit, a little above the file limit, because the default 1 MiB refuses the upload before the route runs.
- **Rename on store:** generated ID as the storage key. Keep the original filename only as sanitized display metadata.
- **Store outside the web root**, in private object storage. Serve through an authorized endpoint (A01) with `Content-Disposition: attachment`, the stored content type, and `X-Content-Type-Options: nosniff`.
- **Images:** re-encode server-side, which strips metadata and polyglot payloads. Cap pixel count against decompression bombs (`PIL.Image.MAX_IMAGE_PIXELS`).
- **SVG and HTML are script.** Reject them, or sanitize them and serve only as attachments.
- **Archives:** reject entries whose resolved path escapes the target (zip slip). Cap entry count and total uncompressed size.
- Run a malware scan where available; quarantine until it passes.

```python
MAX_BYTES = 5 * 1024 * 1024
SIGNATURES = {"application/pdf": b"%PDF-", "image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}

async def accept_upload(file: UploadFile) -> StoredFile:   # already on disk by now: the route's body limit capped it
    head = await file.read(8)
    content_type = next((ct for ct, sig in SIGNATURES.items() if head.startswith(sig)), None)
    if content_type is None:
        raise UnsupportedFileType()
    key, size = uuid4().hex, len(head)
    async with storage.writer(key) as out:          # writer deletes the partial object on exception
        await out.write(head)
        while chunk := await file.read(64 * 1024):
            size += len(chunk)
            if size > MAX_BYTES:
                raise FileTooLarge()
            await out.write(chunk)
    return StoredFile(key=key, content_type=content_type, size=size, display_name=safe_display_name(file.filename))

# archive extraction
base = target_dir.resolve()
for member in archive.infolist():
    dest = (base / member.filename).resolve()
    if not dest.is_relative_to(base):
        raise UnsafeArchive(member.filename)
```

**Flags:**
- Type decided by extension or `Content-Type` alone
- Whole upload buffered before the size check
- Original filename used as the storage path
- Uploads served inline from the app's origin, or from a public bucket
- SVG/HTML accepted and served inline
- Archive extraction with no path-escape check

---

## 4. Security Headers & CSP

**Baseline for every response** (set once in the outermost gateway middleware, so replies that another middleware writes, such as a 413, 429 or 500, carry them too):

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (add `preload` only deliberately) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (`no-referrer` for sensitive apps) |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()`; grant only what's used |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cache-Control` | `no-store` on any response containing personal or financial data |

**No `Server` header.** uvicorn sends `server: uvicorn` by default: run it with `--no-server-header`. Kestrel: `ConfigureKestrel(o => o.AddServerHeader = false)`. Node's `http` and Go's `net/http` send none.

**JSON API CSP:**
```
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
```

**Vite SPA CSP** (production build, served by the static host or reverse proxy):
```
default-src 'self';
script-src 'self';
style-src 'self';
img-src 'self' data:;
font-src 'self';
connect-src 'self' https://<api-host>;
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
object-src 'none';
upgrade-insecure-requests
```
- **Roll out as `Content-Security-Policy-Report-Only` first**, fix violations, then enforce.
- React `style={...}` props are applied through the CSSOM and aren't blocked by `style-src`. Libraries that inject `<style>` elements are blocked. If one is needed, add a nonce or, as a last resort, `'unsafe-inline'` **for `style-src` only**.
- **Never** `'unsafe-inline'` or `'unsafe-eval'` in `script-src`. A library that requires them is a finding.
- The Vite dev server needs a looser policy. Apply this CSP to production builds only, not by weakening it for everyone.

**Flags:**
- No CSP, or `script-src` containing `'unsafe-inline'`/`'unsafe-eval'`/`*`
- Missing `frame-ancestors` (clickjacking)
- Sensitive responses cacheable (`no-store` missing)
- CSP enforced for the first time without a report-only period
- A `Server` header naming the app server (uvicorn's default)

---

## 5. Rate Limiting Design

Implemented once as gateway middleware (API item 8). Configured per route group.

- **Keys:**
  - Authenticated traffic: identity ID.
  - Anonymous traffic: client IP, taken from forwarded headers **only when they come from a known proxy**. Directly on Azure App Service, which has no fixed proxy IPs, use the **last** `X-Forwarded-For` entry with its `:port` stripped: the front end appends what it saw, and everything to its left is the caller's to forge. Behind Front Door or API Management, count back one entry per trusted hop.
  - Credential endpoints: per account *and* per IP, so neither spraying nor single-account brute force works.
  - **Shared service key** (one `X-Api-Key` for a headless caller, no account to count by): a per-IP lockout alone is allowed when the key is from a CSPRNG with ≥ 128 bits, only failures count, a locked IP gets `429` without its key being checked, and each failure is logged as `authn.login.failure` (§7) to alert on. A caller on shared outbound IPs (Logic Apps, other PaaS) can be locked out by a neighbour: give it its own outbound IP, or an IP allow-list.
  - Sensitive business flows: per account plus per device or flow (API6).
- **Unauthenticated limits belong at the edge** (Front Door WAF, API Management) when there is one: a per-IP limit in the app also locks out everyone behind one NAT (an office, a mobile carrier).
- **Algorithm:** sliding window or token bucket. Use a **shared store** (Redis) whenever more than one instance or worker counts. In-memory limiting is fine locally, and deployed only on **one instance with one worker**, written down where the limiter is defined (each instance and worker counts on its own). Move to Redis before scaling out or adding a worker.
- **Response:** `429` with `Retry-After`, rendered through the envelope as `error.code = "rate_limited"`. Log `ratelimit.exceeded` (§7).

**Starting limits** (tune per project; financial apps keep the strict end):

| Route group | Limit |
|---|---|
| Login | 5 / 15 min per account; 20 / 15 min per IP |
| OTP send | 3 / 15 min per account |
| OTP verify | 5 attempts per issued code, then invalidate the code |
| Password reset request | 3 / hour per account |
| General authenticated API | 100 / min per identity |
| Expensive (export, search, report) | 10 / min per identity |
| LLM chat turn | 20 / min per session + a daily token budget per customer |

| Stack | Built-in / library | Trusted-proxy config |
|---|---|---|
| FastAPI | `slowapi` (Redis storage) | `uvicorn --proxy-headers --forwarded-allow-ips=<proxy ips>`; on App Service, the last `X-Forwarded-For` entry (above). Never `--forwarded-allow-ips="*"`: uvicorn then trusts every hop and returns the leftmost entry, which the caller sets |
| Hono | `hono-rate-limiter` (Redis store) | read `X-Forwarded-For` only behind a known proxy; otherwise `getConnInfo(c)` |
| ASP.NET Core | `AddRateLimiter` + `RequireRateLimiting("policy")` | `ForwardedHeadersOptions.KnownProxies` / `KnownNetworks` |

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", ctx => RateLimitPartition.GetSlidingWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new SlidingWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(15), SegmentsPerWindow = 3 }));
});
app.MapPost("/api/v1/auth/login", Login).RequireRateLimiting("login");
```

**Testing an in-process limiter.** Its counts are process-wide, so an autouse fixture resets every limiter before and after each test. Give the limiter a `clock` parameter, so window and lockout tests move a fake clock instead of sleeping.
```python
class RateLimiter:
    def __init__(self, name: str, limit: int, window_seconds: float, clock: Callable[[], float] = time.monotonic): ...

# tests/conftest.py
@pytest.fixture(autouse=True)
def _fresh_limits():
    rate_limit.reset_all()   # registry of every limiter the module created
    yield
    rate_limit.reset_all()

def test_the_window_slides():
    clock = FakeClock()      # a callable whose .now the test moves
    limiter = RateLimiter("t", limit=2, window_seconds=60, clock=clock)
    limiter.hit("a"); clock.now += 30; limiter.hit("a")
    assert limiter.hit("a") == 30        # seconds until the first call leaves the window
    clock.now += 31
    assert limiter.hit("a") is None
```

### Repeated validation failures (optional)

For APIs whose clients are built from the contract (`testing.md` §4), so a `422` is rare. It adds to the limits above and never replaces them: a `422` was already rejected, and most attacks send valid input.

- **Log first.** Record each `422` as `input.validation.failed` (§7) and alert on a jump, especially after a deploy. Add the limit only when the logs show single clients sending many.
- **Never act on one `422`.** An old tab, an old app version or a mismatch you shipped all cause them. Start at 20 in 10 minutes from one client, then `429` with `Retry-After` for 15 minutes. The block expires by itself.
- **Same keys and shared store as above.** If the store is down, let the request through and log a WARNING, as in §12.
- **Count after the response.** A limiter that decides before the handler runs can't see the status, so a small middleware in the limiter's place reads it on the way out.
- **Many clients at once is your bug.** When more than 5 clients reach the limit within 10 minutes, stop blocking and alert.
- **Detect-only first**, behind a setting. Keep it off in local and CI runs, where Schemathesis sends invalid input on purpose (`testing.md` §4).

**Flags:**
- Credential or OTP endpoints with no limit, or an IP-only limit (except a shared service key meeting the conditions above)
- Rate limiting keyed on a client-supplied header with no trusted-proxy check: the leftmost `X-Forwarded-For` entry, or uvicorn `--forwarded-allow-ips="*"`
- In-memory limiter deployed with more than one instance or worker, or without that being written down
- A per-IP limit in the app where an edge (Front Door, API Management) could hold it
- An OTP code that survives unlimited verify attempts
- A client blocked after a single `422`, or permanently

---

## 6. Error Handling

- **One path for errors:**
  - Feature `exceptions/` define typed errors, each with a stable `code` and a `statusCode`.
  - `error-mapper.ts` renders them through the envelope (API items 5–6).
  - Anything unmapped becomes `500 internal_error` with a generic message. FastAPI answers it in the request-context middleware (`backend-fastapi.md` §3), not in an `Exception` handler: Starlette runs that one outside every middleware, so its reply has no CORS headers or `X-Request-ID`.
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

---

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
| `input.validation.failed` | INFO | On sensitive endpoints; on every endpoint when `422`s are rare (§5). Route and field names only, never the values |
| `webhook.rejected` | WARN | Signature, timestamp, or replay failure |
| `ratelimit.exceeded` | WARN | Any 429, with the limit that tripped as `reason`. A detect-only limit logs it too, with `outcome=detected` |
| `honeypot.path.hit` / `honeypot.client.blocked` | INFO / WARN | Decoy path requested / repeat hits led to a temporary block (§12) |
| `honeypot.decoy.used` | CRITICAL | A decoy key, account or record was used (§12) |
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

---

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
- A committed value that looks like a secret, even if it might be a decoy: treat it as real until the user confirms otherwise (§12)

---

## 9. Frontend (React/Vite)

- **XSS:** React escapes by default; keep it that way.
  - `dangerouslySetInnerHTML` only with DOMPurify-sanitized content, plus a comment explaining why.
  - User-supplied URLs in `href`/`src` go through `safeHref`: `http:`/`https:`/`mailto:` only, no `javascript:` or `data:`.
- **Nothing secret in the bundle:** every `VITE_*` variable is compiled into public JS. Only non-secret config belongs there (API base URL, public feature flags).
- **Token storage:**
  - Prefer `HttpOnly` `Secure` `SameSite` cookies set by the server.
  - If bearer tokens are unavoidable, `getAuthToken()` (`frontend-data-layer.md` §3) reads from **memory**, and the refresh token sits in an `HttpOnly` cookie.
  - Never use `localStorage`/`sessionStorage`. That includes Zustand `persist` and TanStack Query cache persistence, for tokens or personal data.
  - **Exception: Microsoft SSO (MSAL).** The house sign-in is Microsoft SSO (`frontend-app-shell-and-quality.md` §16) through `@azure/msal-browser`, and MSAL's own token cache may use its default `cacheLocation: "sessionStorage"`. The exception is narrow:
    - Only MSAL's cache. App code never copies a token out of MSAL into storage, a Zustand store, or a query cache.
    - Tokens are fetched per request with `acquireTokenSilent` in the shared `apiClient` interceptor, never stored in a variable that outlives the call.
    - `sessionStorage`, not `localStorage` (`localStorage` only with an explicit, noted decision).
    - The CSP (§4) and XSS rules above matter more here, because a script on the page can read that cache.
- **CSRF (cookie auth):**
  - Configure the token once on the shared `apiClient`.
  - Since axios 1.6, the XSRF header is sent only to same-origin URLs unless `withXSRFToken` is set. Set it deliberately when the API is on another origin.
  - No state changes on `GET`.
- **Open redirects:** post-login `?redirect=`/`?next=` values must resolve to the same origin.
- **Client checks are UX:** route guards, disabled buttons, and Zod form validation are convenience. The server enforces everything again.
- **Build output:**
  - Production source maps are not publicly served. Vite's default `build.sourcemap: false`; use `'hidden'` if uploading maps to an error tracker.
  - No `console.log` of tokens, auth state, or API responses containing personal data.
- **Third-party scripts:** pinned versions with SRI, or self-hosted. Links that open user content in a new tab use `rel="noopener noreferrer"`.

```ts
// lib/security/safeHref.ts
const SAFE_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
export function safeHref(raw: string): string | undefined {
  try {
    const url = new URL(raw, window.location.origin);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

// lib/security/safeRedirect.ts — rejects //evil.com, /\evil.com, https://evil.com
export function safeRedirect(target: string | null, fallback = '/'): string {
  if (!target) return fallback;
  try {
    const url = new URL(target, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}

// lib/auth/msal.ts — Microsoft SSO: the one allowed web-storage token cache
export const msal = new PublicClientApplication({
  auth: { clientId: env.VITE_ENTRA_CLIENT_ID, authority: env.VITE_ENTRA_AUTHORITY, redirectUri: '/' },
  cache: { cacheLocation: 'sessionStorage' },
});
await msal.initialize(); // required before any other MSAL call (msal-browser v3+)

// lib/api/client.ts — token fetched per request, never stored by app code
apiClient.interceptors.request.use(async (config) => {
  const account = msal.getActiveAccount();
  if (account) {
    const { accessToken } = await msal.acquireTokenSilent({ scopes: [env.VITE_API_SCOPE], account });
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// lib/auth/tokenStore.ts — non-MSAL bearer tokens: memory only; lost on reload, re-obtained via the refresh cookie
let accessToken: string | null = null;
export const getAuthToken = () => accessToken;
export const setAuthToken = (token: string | null) => { accessToken = token; };

// sanitized HTML — the only acceptable dangerouslySetInnerHTML
// CMS-provided announcement body; sanitized because it's authored outside this app
<div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(body, { USE_PROFILES: { html: true } }) }} />

// lib/api/client.ts — cookie auth + CSRF
export const apiClient = axios.create({
  baseURL: env.VITE_API_URL,
  withCredentials: true,
  xsrfCookieName: 'XSRF-TOKEN',
  xsrfHeaderName: 'X-XSRF-TOKEN',
});
```

**Flags:**
- `dangerouslySetInnerHTML` with unsanitized or input-derived content
- A user-supplied URL in `href`/`src` without a protocol check
- A secret, private key, or privileged API key in a `VITE_*` variable or anywhere in `src/`
- Auth or refresh token in `localStorage`/`sessionStorage`, Zustand `persist`, or a persisted query cache — other than MSAL's own `sessionStorage` cache (the SSO exception above)
- A token copied out of MSAL into app state or storage, or MSAL's cache set to `localStorage` with no noted decision
- Cookie-authenticated mutation with no CSRF protection
- Redirect target from a query param without a same-origin check
- A security decision made only in the client
- Public production source maps; `console.log` of tokens or personal data

---

## 10. Untrusted Parsing (XML/XXE, Archives, Spreadsheets)

Parsing an untrusted document is a trust boundary. Upload transport, type
allow-listing, storage, and archive path-safety are in §3 — this section is
the **parser layer**: how a format turns input into file read, SSRF, code
execution, or resource exhaustion. Maps to A05 (Injection), A08 (Integrity),
and API4 (Resource Consumption). ASVS 5.0 V5 is the depth reference.

### XML / XXE

- **Harden every XML parser on untrusted input**, including XML hidden inside other formats (SVG, DOCX/XLSX, SAML, SOAP). Disable DTD processing, external general and parameter entities, and XInclude at construction, and bound entity expansion (billion laughs).
- **Prefer JSON.** Accept XML only where a contract requires it.
- If the parser must resolve any URI, restrict schemes to an allow-list — no `file://`, `php://`, `jar://`, and no `http://` into private/metadata ranges (the SSRF rules in `security-web-api.md` A01 apply to entity fetches too).
- Generic parse errors only; never echo file contents or paths from a failed parse (§6).

```python
# Python — defusedxml for any untrusted XML; forbids DTDs/entities by default
from defusedxml.ElementTree import fromstring
doc = fromstring(untrusted_bytes)                # raises on a DOCTYPE/entity

# lxml, when required: disable DTD, entities, and network at the parser
from lxml import etree
parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, dtd_validation=False)
```
```csharp
// .NET — DtdProcessing.Prohibit is the default on XmlReaderSettings since .NET Core; keep it, and null the resolver
var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersFromEntities = 1024 };
using var reader = XmlReader.Create(stream, settings);
```
```ts
// Node — avoid DTD-processing XML libraries on untrusted input. With fast-xml-parser,
// keep processEntities:false and do not enable DOCTYPE/entity support.
```
```go
// Go — encoding/xml never fetches external entities or processes DTDs, and rejects unknown
// entities while Decoder.Strict is true (the default). Keep Strict, never fill Decoder.Entity
// from input, and bound the size.
dec := xml.NewDecoder(io.LimitReader(r, 1<<20))
```

**Flags:**
- An XML parser on untrusted input at defaults (DTD / external entities enabled)
- SVG / DOCX / XLSX / SAML parsed without disabling entities
- A parser resolving `file://` / `http://` / `php://` entity URIs
- No bound on entity expansion (billion laughs)
- Parse errors echoing file contents or paths to the client

### Archives & decompression

- Path-escape (zip slip), entry-count, and uncompressed-size caps are in §3. Add here: cap **nesting depth** and total expansion ratio so a recursive/nested archive (zip bomb) can't exhaust disk or memory, and do the extraction under a bounded timeout, failing closed (A10).

### Spreadsheets / CSV (formula injection)

- **Neutralize formulas on export.** A user-derived cell beginning with `=`, `+`, `-`, `@`, tab, or CR is executed as a formula when the CSV/XLSX is opened in Excel/Sheets, which can exfiltrate data or run commands. Prefix such cells with `'` (or quote-wrap) on every user-derived cell of any file the app generates for download.
- This is **output encoding at the file sink** (A05), the same idea as HTML-escaping: input validation doesn't cover it, because a leading `=` is valid data.

```python
def csv_safe(value: str) -> str:
    return "'" + value if value and value[0] in ("=", "+", "-", "@", "\t", "\r") else value
```

**Flags:**
- A CSV/XLSX export built from user data without neutralizing leading `= + - @`
- Document/image converters (ImageMagick, LibreOffice, PDF) run on untrusted input without a sandbox or resource limits
- Decompression or parsing of untrusted input with no timeout or memory bound

---

## 11. Post-Quantum Readiness & Crypto-Agility

A cryptographically relevant quantum computer (CRQC) breaks every public-key algorithm in common use today: RSA, ECDH/ECDSA, X25519/Ed25519 (Shor). It only weakens symmetric crypto and hashes (Grover), so AES-256, SHA-256+, HMAC, Argon2id and bcrypt stay. The replacements are NIST **FIPS 203 ML-KEM** (key establishment), **FIPS 204 ML-DSA** and **FIPS 205 SLH-DSA** (signatures). NIST IR 8547 (draft) plans to deprecate 112-bit RSA/ECC after 2030 and disallow it after 2035. Use **2030** as the planning horizon.

Two risks, two urgencies:
- **Confidentiality — harvest now, decrypt later (act now).** Traffic and wrapped keys recorded today can be decrypted once a CRQC exists. Anything that must stay secret past 2030 needs post-quantum key exchange **today**.
- **Authenticity — forgery (plan now, migrate later).** A signature can only be forged once a CRQC exists, so short-lived tokens and real-time challenge-response are low risk. What matters is **long-lived roots of trust that can't be changed in the field**: firmware signing keys, device identity keys, private CAs, pinned keys. Those need agility designed in now.

**Rules**
- **Symmetric floor:** new encryption uses AES-256-GCM (name the key size: a 32-byte key, Tink `AES256_GCM`, never "the default"); hashes are SHA-256 or stronger; MACs are HMAC-SHA256+. Existing AES-128 is still NIST-acceptable — don't churn it, just don't choose it for new work.
- **TLS 1.3 with hybrid key exchange on every hop.** Hybrid `X25519MLKEM768` exists only in TLS 1.3, so TLS 1.2 can't carry post-quantum key exchange. Current runtimes offer the hybrid group by default: Go ≥ 1.24, Node ≥ 22.20 / 24.5, and OpenSSL ≥ 3.5, which is what Python's `ssl` and .NET on Linux link against. So: **keep runtimes current, and never pin a TLS version, cipher or group list that drops TLS 1.3 or the hybrid group.** Allow TLS 1.2 only for a named client that needs it, and record the reason. Where TLS terminates on a platform (App Service front end, Front Door, a CDN, a managed DB gateway), the platform decides the key-exchange groups: check what it offers, record it in the inventory, and don't assume.
- **Wrap keys symmetrically.** In envelope encryption, wrap the data keys with a **symmetric** key-encryption key (AES-256 key wrap, a managed-HSM AES key, or the provider's symmetric KMS key). A data key wrapped with RSA-OAEP or ECDH and stored next to long-lived data is a harvest-now target.
- **Crypto-agility — the algorithm is data, not code:**
  - Every signed or encrypted format carries an algorithm or version identifier: JWT `alg` + `kid`, a COSE/JOSE header, or a **version byte** in a custom protocol.
  - Stored public keys and ciphertexts keep their algorithm next to them (an `alg` column or key metadata), so old and new can coexist.
  - Verifiers take their **allow-list of algorithms from config**. It is still pinned: never "whatever the token says".
  - All crypto calls go through **one place per service** (an adapter or `core/crypto` module), so swapping an algorithm is one change, not a search.
  - Migrations run **side by side**: verifiers accept old and new (or a hybrid/composite) during a rollout window, then drop the old. No downgrade: once a key or device is on the new algorithm, the old one is rejected for it.
- **Post-quantum signatures when the ecosystem is ready, never hand-rolled.** ML-DSA for JOSE/COSE is standardized (RFC 9964: `ML-DSA-44/65/87`, key type `AKP`). For tokens an IdP issues (Entra ID), follow the IdP's roadmap; agility makes adoption a config change. Library status (check `IsSupported` / release notes before relying on it):
  - .NET 10: `MLKem` stable; `MLDsa`, `SlhDsa`, `CompositeMLDsa` experimental (`SYSLIB5006`). Needs Windows with PQC CNG or Linux with OpenSSL ≥ 3.5.
  - Python: `cryptography` ≥ 48 (ML-KEM, ML-DSA under `hazmat`).
  - Go: `crypto/mlkem` since 1.24; check the release notes for ML-DSA in the standard library.
  - Node: ML-KEM / ML-DSA through `crypto` on OpenSSL 3.5-based releases.
- **Only NIST-final algorithms, through vetted libraries.** No pre-standard drafts (`Kyber`, `Dilithium`, `X25519Kyber768Draft00`), and no evaluation-grade libraries (liboqs, Espressif `esp-pqc`) in production. No home-made hybrid combiners: use the standardized hybrid TLS group or composite signatures.
- **Size the formats.** Post-quantum keys and signatures are large. Size headers, DB columns, BLE payloads (`firmware-esp-idf.md` §9) and certificate chains before adopting.

  | Algorithm | Public key | Signature / ciphertext | Classical comparison |
  |---|---|---|---|
  | ML-KEM-768 | 1,184 B | 1,088 B ciphertext | X25519: 32 B |
  | ML-DSA-44 | 1,312 B | 2,420 B | Ed25519: 32 B key, 64 B sig |
  | ML-DSA-65 | 1,952 B | 3,309 B | ECDSA P-256: ~64 B key and sig |

- **Crypto inventory.** Each project keeps a short table of what uses crypto. Put it in the README's security section, or in `docs/security/crypto-inventory.md` if the project already has `docs/security/` (the Scope rule in `SKILL.md`). Columns: **use · algorithm · where · key lifetime · how long the protected data must stay secret / signature must stay trusted · PQ status · migration path or accepted risk (with owner)**. Update it in the same change as any crypto change.
- **Decide with the Mosca test.** If *how long the data must stay secret* + *how long migration will take* reaches past 2030, migrate key exchange now. If a root of trust can't be rotated in the field and the device outlives 2030, record it as an accepted risk with an owner (`security-threat-model-and-tests.md` §2).

**Flags:**
- A hop carrying data that must stay confidential past 2030 that's capped at TLS 1.2, or configured with a cipher/group list that excludes `X25519MLKEM768`
- TLS 1.2 allowed with no named client and recorded reason
- Data keys wrapped with RSA/ECDH and stored alongside long-lived data
- AES-128, or an unspecified key size, chosen for new encryption
- A signed/encrypted format or device protocol with no algorithm or version field; public keys stored without their algorithm
- A verifier's algorithm hard-coded at several call sites instead of one config allow-list; an algorithm read from the token itself
- Pre-standard PQ algorithms, evaluation-grade PQ libraries, or a hand-rolled hybrid combiner in production
- A long-lived root of trust (firmware signing, device identity, private CA, pinned key) with no migration path or accepted-risk entry
- A crypto change with no matching update to the project's crypto inventory

---

## 12. Honeypots & Decoys

**Optional, for internet-facing backends.** Suggest it when planning one, and build it only if the project wants it. A decoy is something no real user or job has a reason to touch, so contact with it is a signal. It detects; it never replaces auth, ownership checks or rate limits (§5).

### Decoy paths (low confidence)

Bots probe these on every public host. One hit means little, so count them and don't alert on each one.

| Group | Common paths |
|---|---|
| Secrets and source control | `/.env`, `/.env.production`, `/.git/config`, `/.git/HEAD`, `/.svn/entries`, `/.aws/credentials`, `/.ssh/id_rsa`, `/.vscode/sftp.json` |
| WordPress and PHP | `/wp-login.php`, `/wp-admin`, `/wp-config.php`, `/xmlrpc.php`, `/phpinfo.php`, `/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php` |
| Database and server consoles | `/phpmyadmin`, `/pma`, `/adminer.php`, `/manager/html`, `/solr/admin`, `/server-status` |
| Framework debug pages | `/actuator/env`, `/actuator/heapdump`, `/_profiler`, `/telescope/requests`, `/elmah.axd`, `/trace.axd` |
| Backups and dumps | `/backup.zip`, `/backup.sql`, `/db.sql`, `/dump.sql` |
| Device exploits | `/cgi-bin/luci`, `/boaform/admin/formLogin`, `/HNAP1` |

- **Never a decoy:** a path the project or its platform serves, anything under `/.well-known/`, `/robots.txt`, `/favicon.ico`, health probes, Azure App Service's `/robots933456.txt`, or paths people type by guessing (`/admin`, `/login`). A test fails the build if the list overlaps the registered routes.
- **Response:** exactly what any unknown path returns. No fake content and no deliberate delay, which ties up your own connections.
- **Placement:** one middleware right after request context and before auth. With a WAF, Front Door or API Management in front, do it there instead; Function Apps always do.
- **Block on repetition, and only for a while.** Start at 5 hits in 10 minutes from one IP, then a 30-minute block that expires by itself. Never block permanently: mobile carriers and offices share IPs.
- **Enforce the block in the rate limiter (§5):** it already keys anonymous traffic by IP and signed-in traffic by identity, so signed-in users behind the same IP keep working. Blocked clients get the normal `429` with `Retry-After`.
- **Don't count requests with `Sec-Fetch-Site: cross-site`.** Otherwise any page that embeds a decoy URL as an image gets its visitors blocked.
- **Client IP** comes only from a known proxy (§5); group IPv6 by `/64`. Allow-list the load balancer, uptime monitors and approved scanners.
- **Counters and blocks live in the shared store.** If the store is down, let the request through and log a WARNING. This is a deliberate exception to failing closed (A10), because the block is an extra layer and not an access check.
- **Ship in detect-only mode first.** A setting switches blocking on, and off again in an incident.

### Decoy credentials and records (high confidence)

Nothing real uses these, so one hit is an incident.

| Decoy | Trips when |
|---|---|
| API key in the app's own key format | It's presented to the API |
| Account nobody uses | A login has the *correct* planted password. A wrong password is ordinary guessing (§5) |
| Record nobody opens | It's fetched by ID. Leave it out of lists, reports, billing and analytics |

- **No access, ever.** A decoy key or login gets the same generic `401` as a wrong one and never creates a session. A decoy record returns `404`.
- **Alert a person immediately** with `honeypot.decoy.used` (§7), carrying the decoy's ID and never its value.
- **Then contain it.** Revoke the session that fetched a decoy record. For a leaked key or password, treat the place it was planted as compromised and rotate the real secrets kept there. Blocking the IP isn't enough.
- **The code holds no decoy values.** It loads decoy IDs and a SHA-256 hash of each decoy key through the secrets loader (§8). Decoy account passwords go through normal password storage (§1).
- **Real customer or financial data sets** need the data owner's approval before a decoy record goes in.

### Decoys and coding agents

- **Never commit a decoy value, or a comment that calls something a decoy.** The comment tips off whoever reads the repo, `gitleaks` blocks the value, and people learn to ignore scanner hits.
- **A person creates and plants decoys outside the repo**, on a host, in a secrets manager or on a wiki page. The agent writes the detection code and the steps. Tests generate their own values at run time.
- **Keep a restricted register outside the repo:** decoy ID, type, where it's planted, owner and date. The project docs name who owns the register, not where the decoys are.
- **An agent treats anything that looks like a secret as real.** It doesn't use, test, print or delete it, and doesn't decide by itself that it's a decoy. It tells the user the file and key name, and the user checks the register. A decoy reported as a leak costs a minute; a real leak dismissed as a decoy is a breach.

**Flags:**
- A permanent block, or a block after a single decoy-path hit
- A decoy path that a real route, health probe or platform check uses
- A decoy value, or a comment naming one, in the repo
- A decoy credential that grants any access, even read-only
- A secret-looking value dismissed as "probably a honeypot" without checking the register
