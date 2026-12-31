# Security: OWASP Top 10:2025 & API Security Top 10:2023

Web-application and HTTP-API security conventions, mapped onto the house
backend architecture (`backend-architecture.md`). Unsafe/safe code for access
control, misconfiguration, SQL, JWTs, mass assignment and limits is in the
stack's file, under the same IDs (`backend-fastapi.md`, `backend-hono.md`, `backend-aspnet.md`,
`backend-go.md`); Python samples here show a rule that reads the same in any
stack. A03 is in `security-supply-chain.md`, A04 and A07 in `security-auth-crypto.md`.
Entry point: `security-owasp.md`; review checklist: `reviewing.md` §2. `SKILL.md` lists the files for
sessions, uploads, headers, rate limits, error replies and security logging.

Code samples are sketches of the *pattern*, not drop-in files — names like
`Identity`, `OrderManager`, `envelope()` stand for the project's own types.

## Table of contents
- [A01 Broken Access Control (incl. SSRF)](#a01-broken-access-control-incl-ssrf)
- [A02 Security Misconfiguration](#a02-security-misconfiguration)
- [A05 Injection](#a05-injection)
- [A06 Insecure Design](#a06-insecure-design)
- [A08 Software or Data Integrity Failures](#a08-software-or-data-integrity-failures)
- [A09 Security Logging & Alerting Failures](#a09-security-logging--alerting-failures)
- [A10 Mishandling of Exceptional Conditions](#a10-mishandling-of-exceptional-conditions)
- [API Security Top 10:2023](#api-security-top-102023)

---

## A01 Broken Access Control (incl. SSRF)

- **Deny by default:** every route requires auth via `auth.middleware.ts` (API item 9). A public endpoint is an explicit, commented opt-out, never what you get by forgetting a dependency.
- **Object-level checks live in data access**, not the route: `repository.ts` scopes every query on an owned resource by the authenticated owner/tenant, or `repository.proxy.ts` layers the check on. The owner/tenant ID comes from the resolved identity, **never** from path, query, or body.
- **Function-level checks** are the scope guard in `manager.ts`'s guard chain (API item 17). Admin/back-office operations live under their own route group with their own scope, not behind a flag on a normal endpoint.
- Return `404` (not `403`) for another caller's resource when existence itself is sensitive, so IDs can't be enumerated. "Not yours" and "doesn't exist" are the same exception.
- Client-side route guards and hidden buttons are UX only; the server re-checks everything.
- **WebSocket endpoints authenticate during the handshake**, before they accept, and check `Origin` against the CORS allow-list: browsers don't apply CORS to WebSockets, so any site can open one with the user's cookies.

*Code per stack: A01 in the stack's file.*

### SSRF

Any outbound request whose URL or host comes from input (webhook registration in API item 14, URL previews, fetch-by-URL imports) goes through an adapter that does all of the following:
- allow-lists the scheme (`https`) and the hosts
- resolves DNS and rejects private, loopback, link-local, and metadata ranges
- disables redirects, or re-validates every hop

```python
ALLOWED_HOSTS = frozenset({"hooks.partner.example"})

def validate_outbound_url(url: str) -> str:
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in ALLOWED_HOSTS:
        raise OutboundUrlRejected(url)
    for *_, sockaddr in socket.getaddrinfo(parts.hostname, parts.port or 443):
        ip = ipaddress.ip_address(sockaddr[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise OutboundUrlRejected(url)
    return url

# then: httpx.AsyncClient(follow_redirects=False, timeout=10.0)
```
Validate-then-connect leaves a DNS-rebinding window. Where the threat is real (user-registered webhook URLs), connect to the IP you validated, or send egress through a proxy that enforces the same rules.

**Flags:**
- A route with no auth dependency and no comment explaining why it's public
- A repository query fetching an owned resource by ID alone
- Owner/tenant/user ID read from the request body or query string for authorization
- `403` vs `404` revealing whether another caller's resource exists
- `IgnoreQueryFilters()` outside an admin repository, or without a justification comment
- Outbound `httpx`/`fetch`/`HttpClient`/`http.Client` call with a caller-supplied URL and no host allow-list, or with redirects followed

## A02 Security Misconfiguration

- Environment-driven config with **secure defaults**: debug, verbose errors, and interactive docs are off unless `ENV=local`.
- Error responses go through `error-mapper.ts` + envelope (API items 5–6). Never put a raw stack trace, SQL error, or framework debug page on the wire. See `security-errors-logging.md` §6.
- Security headers are set once in gateway middleware (values in `security-headers-rate-limits.md` §4). CORS follows API item 18.
- Interactive docs (`/docs`, `/redoc`, `/openapi.json`, Swagger UI) are disabled or auth-gated outside local unless the API is deliberately public.
- No default credentials, sample accounts, or seeded admin users outside local.

*Code per stack: A02 in the stack's file.*

**Flags:**
- `debug=True`, a developer exception page, or verbose errors not gated on environment
- Exception message / stack trace / SQL text returned in an error body
- Swagger/OpenAPI UI exposed unauthenticated in a non-local config
- No security-header middleware; CSP absent, or using `unsafe-inline`/`unsafe-eval` for scripts
- CORS `allow_origins=["*"]` together with `allow_credentials=True`

## A05 Injection

- **SQL is parameterized, always.** Dynamic *identifiers* (sort column, direction, table) are allow-listed through a `schema/` enum (API item 4) and mapped to real columns, never interpolated. `LIKE` input escapes `%`, `_`, and the escape character.
- **Shell/OS:** avoid. If unavoidable, pass an argument array with no shell, and mark where options end so input can't be read as one: `--` before file arguments. In git, `--` means "paths follow", so a branch or commit goes after `--end-of-options` instead.
- **Encode output at the sink** (API item 19): HTML-escape for HTML, attribute-escape for attributes, header-safe for headers. Schema validation does not protect against injection.
- **Templates:** never build a template from input (server-side template injection). Input goes in as template *data*.
- **Untrusted input is deserialized** with data-only formats only (A08).
- **XML is parsed with a hardened parser** — DTDs, external general and parameter entities, and XInclude disabled — or not accepted at all. This blocks XXE (file disclosure / SSRF) and entity-expansion DoS, and applies to XML hidden inside other formats (SVG, DOCX/XLSX, SAML). Per-stack config and CSV/spreadsheet formula injection: `security-uploads-parsing.md` §10.

*Code per stack: A05 in the stack's file.*

**Shell**
```python
# unsafe
subprocess.run(f"git log {ref}", shell=True)
# safe
subprocess.run(["git", "log", "--end-of-options", ref, "--"], check=True, timeout=30)
```
**Flags:**
- Any string-built query, even with "trusted" or "already validated" input
- `ORDER BY` / column / table name taken from a request param without an allow-list
- `sql.raw()`, `FromSqlRaw`/`ExecuteSqlRaw`, `text()`, or Go `Query`/`Exec` built with f-strings, concatenation or `fmt.Sprintf`
- `shell=True`, `child_process.exec`, `exec.Command("sh", "-c", …)`, `eval`, `exec`, or `new Function` on anything derived from input
- A template string compiled from input (`Template(user_text)`, `Environment().from_string(user_text)`)
- An XML parser on untrusted input left at defaults (DTD/external entities enabled), or XML accepted where JSON would do
- A CSV/XLSX export built from user data without neutralizing leading `= + - @` (formula injection — `security-uploads-parsing.md` §10)

## A06 Insecure Design

- Design the abuse cases alongside the happy path. For each new flow, ask what happens if the caller repeats it, races it, skips a step, or automates it. The template is in `security-threat-model-and-tests.md` §2.
- **Business values are computed on the server.** Prices, totals, limits, eligibility, and status come from server data via `strategies/`. A client-sent value is a hint at most.
- **State transitions go through `state-machine.ts`**, which rejects illegal ones. A direct `status = ...` assignment from input bypasses the design.
- **Multi-step flows bind their state on the server** (flow ID tied to the caller, step completion recorded) so steps can't be skipped, replayed, or completed by another caller. Idempotency (API item 7) covers replays of writes.
- **Races:** check-then-act on balances, quotas, or single-use codes happens inside one transaction, using a conditional update (`UPDATE ... WHERE remaining > 0`) or a row lock. Never as a read followed by a separate write.

```python
# unsafe — trusts the client's total and lets a race double-spend a voucher
total = body.total
if voucher.uses_left > 0:
    voucher.uses_left -= 1

# safe — server-priced; single conditional update decides who wins
total = pricing.total(await catalog.prices_for(body.item_ids))
result = await session.execute(
    update(Voucher).where(Voucher.id == vid, Voucher.uses_left > 0).values(uses_left=Voucher.uses_left - 1)
)
if result.rowcount != 1:
    raise VoucherExhausted(vid)
```

**Flags:**
- A server endpoint accepting a client-computed price, total, eligibility, or status as authoritative
- A later step of a multi-step flow that doesn't verify the earlier step was completed by the same caller
- A status changed directly from input instead of through the state machine
- A read-then-write on a counter, balance, or single-use resource with no lock or conditional update

## A08 Software or Data Integrity Failures

- **Inbound webhooks/callbacks:** before acting on the payload, verify the HMAC signature over the **raw** body (constant-time), require a timestamp within a short window (≤5 min), and reject delivery IDs already seen.
- **No unsafe deserializers** on untrusted data (table below).
- **Frontend third-party scripts** are pinned with Subresource Integrity, or self-hosted.
- **Artifacts the app consumes** (plugins, model files, data bundles) come from a trusted source with an integrity check.

```python
async def receive_webhook(request: Request) -> None:
    body = await request.body()  # raw bytes, not re-serialized JSON
    ts, sig = request.headers.get("X-Timestamp", ""), request.headers.get("X-Signature", "")
    try:
        age = abs(time.time() - int(ts))
    except (ValueError, OverflowError):  # missing, not a number, or absurdly large
        raise WebhookRejected("timestamp") from None
    if age > 300:
        raise WebhookRejected("stale")
    key = settings.webhook_secret.get_secret_value().encode()  # a SecretStr: hmac takes bytes
    expected = hmac.new(key, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), sig.encode()):  # bytes: a non-ASCII str raises TypeError
        raise WebhookRejected("signature")
    try:
        event = WebhookEvent.model_validate_json(body)
    except ValidationError:
        raise WebhookRejected("payload") from None
    if not await deliveries.mark_seen(event.delivery_id):  # unique insert; False if already present
        return  # replay — acknowledge, don't reprocess
```
| Unsafe on untrusted input | Use instead |
|---|---|
| `pickle`, `shelve`, `marshal`, `yaml.load` | JSON + Pydantic; `yaml.safe_load` |
| `node-serialize`, `eval`-based parsers | `JSON.parse` + Zod |
| `BinaryFormatter`, Json.NET `TypeNameHandling.All/Auto`, `NetDataContractSerializer` | `System.Text.Json` into concrete DTOs |
| Go `encoding/gob` from untrusted sources; decoding into `map[string]any` and type-switching on it | `encoding/json` into concrete structs, unknown fields rejected |

**Flags:**
- A webhook handler that parses or acts on the payload before verifying the signature
- Signature computed over re-serialized JSON instead of the raw body
- No timestamp window or replay check
- A missing or malformed signature or timestamp header that answers 500 instead of a rejection
- Any unsafe deserializer reachable from input
- A CDN `<script>` with no `integrity` attribute or no pinned version

## A09 Security Logging & Alerting Failures

- Log security events with a correlation/request ID, using the shared event vocabulary in `security-errors-logging.md` §7. That covers authn success and failure, authz denials, validation failures on sensitive endpoints, privilege changes, admin actions, rejected webhooks, and rate-limit trips. Domain events (`events/`, Observer) are the natural hook for an audit trail.
- **Never log secrets or sensitive personal data** (API item 20 + the Environment Restrictions in `~/.claude/CLAUDE.md`). Mask using the masking rule.
- Use structured logging (fields), never string concatenation, so newlines and control characters in input can't forge log lines.
- Detection only works if something watches the logs. Record in the design which events should alert, even if alert wiring lives outside the repo.

```python
# unsafe
logger.info(f"login failed for {username} with password {password}")
# safe
logger.warning("authn.login.failure", extra={"actor": pseudonymize(username), "reason": "bad_credentials"})
# request_id is added automatically by the logging context (backend-logging.md §1)
```

**Flags:**
- An authn/authz failure path that returns without logging
- Input concatenated into a log message
- A token, password, OTP, or unmasked sensitive identifier in a log line or exception message

## A10 Mishandling of Exceptional Conditions

- **Fail closed.** When a check can't complete (dependency down, unexpected value, parse failure, timeout), deny or hand off; never fall through to the permissive branch. Unknown codes or enum values from upstream systems mean "not allowed".
- Catch specific exceptions at the layer that can handle them, and let the rest reach `error-mapper.ts`. No bare `except:` / `catch {}` that swallows and continues.
- Writes that fail midway roll back through the unit of work. Never leave state partially applied.
- Every outbound call has a timeout. Retries are capped, use backoff, and only cover idempotent operations.
- Inbound requests have a header/read timeout at the app server, so a slow or partial request can't tie up a worker or create a request-desync timing window (`security-cicd-and-deploy.md` §5).

```python
# unsafe — block-list: any code nobody anticipated is allowed
if block_code in BLOCKED_CODES:
    return deny("blocked")
return allow()

# safe — allow-list: anything unrecognized is denied
if block_code in ALLOWED_CODES:
    return allow()
return deny("unrecognized_block_code")

# unsafe — a failed check becomes a pass
try:
    eligible = await eligibility.check(customer)
except Exception:
    eligible = True
# safe
try:
    eligible = await eligibility.check(customer)
except EligibilityUnavailable:
    return handoff("eligibility_unavailable")
```

| Timeout | Python | TypeScript | .NET |
|---|---|---|---|
| HTTP client | `httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=3.0))` | `fetch(url, { signal: AbortSignal.timeout(10_000) })` / axios `timeout` | `HttpClient.Timeout` + `AddStandardResilienceHandler()` |
| DB | driver/statement timeout in the connection config | pool `statement_timeout` / `query_timeout` | `CommandTimeout` |

**Flags:**
- `except Exception: pass`, an empty `catch`, or catch-log-continue on a security- or consistency-critical path
- An allow/deny decision whose default or `else` branch allows
- An outbound HTTP/DB call with no timeout
- A retry loop with no cap, or retries on a non-idempotent write

## API Security Top 10:2023

Most of these are covered by the API design conventions in
`backend-architecture.md`. The table shows where each one is covered, plus
the extra rule each needs.

| ID | Risk | Covered by | Additional rule |
|---|---|---|---|
| API1 | Broken Object Level Authorization (BOLA) | A01, API item 17 | Owner-scoped repository queries. An ID from the path is never sufficient on its own |
| API2 | Broken Authentication | A07, API item 9 | — |
| API3 | Broken Object Property Level Authorization | `schema/` + `responses/` | Separate request schemas per operation that reject unknown fields. `responses/` DTOs allow-list fields; an entity is never serialized directly. Privileged fields (`role`, `status`, `owner_id`, `balance`, `credit_limit`) can't be written through a general update |
| API4 | Unrestricted Resource Consumption | API items 3, 8 | Enforce a **maximum** page size (not just a default), body-size limits, upload limits (`security-uploads-parsing.md` §3), timeouts, and bounds on expensive operations (exports, full-text search) |
| API5 | Broken Function Level Authorization | A01, API item 17 | Admin routes in a separate route group with their own scope. Never infer privilege from the URL alone |
| API6 | Unrestricted Access to Sensitive Business Flows | A06 | Flow-level limits on anything worth automating (OTP sends, payments, sign-ups, promo redemption): per-account and per-device caps, velocity checks |
| API7 | Server-Side Request Forgery | A01 (SSRF) | — |
| API8 | Security Misconfiguration | A02, API item 18 | — |
| API9 | Improper Inventory Management | API items 2, 12 | Every live version and environment is known. Deprecated versions have a retirement date. No undocumented debug or test endpoints in non-local builds |
| API10 | Unsafe Consumption of APIs | `adapters/` | Third-party responses are untrusted input. Validate their shape in the adapter, timeout every call, require TLS, don't follow redirects blindly, and fail closed on unexpected values |

**API3 — mass assignment**
*Code per stack: API3 in the stack's file.*

**API4 — bounded collections and bodies**

*Code per stack: API4 in the stack's file.*

**API10 — validate what adapters receive**
```python
class CoreBankingAdapter:
    async def get_account(self, account_id: str) -> AccountSnapshot:
        resp = await self.client.get(f"/accounts/{quote(account_id, safe='')}", timeout=10.0)
        resp.raise_for_status()
        return AccountSnapshot.model_validate(resp.json())  # unexpected shape → ValidationError, not a silent dict
```

**Flags:**
- A write schema that accepts unknown fields (mass assignment)
- A repository update that takes a free-form dict, `**kwargs` or `Partial<Entity>` instead of a patch type limited to updatable fields (`backend-architecture.md` → Typed in, typed out)
- An ORM entity/model returned directly instead of a `responses/` DTO
- A `limit` param with no enforced maximum; no request-body size limit, or one that checks only `Content-Length` (chunked bodies pass), or a FastAPI limit whose exception isn't a Starlette `HTTPException` (answered as `400`)
- An adapter passing a third-party payload to `service.ts` without validating it
- An input value placed in an outbound URL path without encoding
