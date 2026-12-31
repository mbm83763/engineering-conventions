# Security: Headers, CSP & Rate Limits

Load when setting up or changing the gateway's security headers, the CSP or a rate limit, or when
adding a login, OTP or other endpoint that people will try to brute-force.

## Table of contents
- [4. Security Headers & CSP](#4-security-headers--csp)
- [5. Rate Limiting Design](#5-rate-limiting-design)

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

## 5. Rate Limiting Design

Implemented once as gateway middleware (API item 8). Configured per route group.

- **Keys:**
  - Authenticated traffic: identity ID.
  - Anonymous traffic: client IP, taken from forwarded headers **only when they come from a known proxy**. Directly on Azure App Service, which has no fixed proxy IPs, use the **last** `X-Forwarded-For` entry with its `:port` stripped: the front end appends what it saw, and everything to its left is the caller's to forge. Behind Front Door or API Management, count back one entry per trusted hop.
  - Credential endpoints: per account *and* per IP, so neither spraying nor single-account brute force works.
  - **Shared service key** (one `X-Api-Key` for a headless caller, no account to count by): a per-IP lockout alone is allowed when the key is from a CSPRNG with ≥ 128 bits, only failures count, a locked IP gets `429` without its key being checked, and each failure is logged as `authn.login.failure` (`security-errors-logging.md` §7) to alert on. A caller on shared outbound IPs (Logic Apps, other PaaS) can be locked out by a neighbour: give it its own outbound IP, or an IP allow-list.
  - Sensitive business flows: per account plus per device or flow (API6).
- **Unauthenticated limits belong at the edge** (Front Door WAF, API Management) when there is one: a per-IP limit in the app also locks out everyone behind one NAT (an office, a mobile carrier).
- **Algorithm:** sliding window or token bucket. Use a **shared store** (Redis) whenever more than one instance or worker counts. In-memory limiting is fine locally, and deployed only on **one instance with one worker**, written down where the limiter is defined (each instance and worker counts on its own). Move to Redis before scaling out or adding a worker.
- **Response:** `429` with `Retry-After`, rendered through the envelope as `error.code = "rate_limited"`. Log `ratelimit.exceeded` (`security-errors-logging.md` §7).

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

- **Log first.** Record each `422` as `input.validation.failed` (`security-errors-logging.md` §7) and alert on a jump, especially after a deploy. Add the limit only when the logs show single clients sending many.
- **Never act on one `422`.** An old tab, an old app version or a mismatch you shipped all cause them. Start at 20 in 10 minutes from one client, then `429` with `Retry-After` for 15 minutes. The block expires by itself.
- **Same keys and shared store as above.** If the store is down, let the request through and log a WARNING, as in `security-honeypots.md` §12.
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
