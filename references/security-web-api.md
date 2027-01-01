# Security: OWASP Top 10:2025 & API Security Top 10:2023

Web-application and HTTP-API security conventions, mapped onto the house
backend architecture (`backend-architecture.md`). Unsafe/safe code for access
control, misconfiguration, SQL, JWTs, mass assignment and limits is in the
stack's file, under the same IDs (`backend-fastapi.md`, `backend-hono.md`, `backend-aspnet.md`,
`backend-go.md`); Python samples here show a rule that reads the same in any
stack. A03 is in `security-supply-chain.md`, A04 and A07 in `security-auth-crypto.md`,
A08 in `security-integrations.md`. `SKILL.md` lists the files for sessions, uploads, headers, rate
limits, error replies and security logging. For a review, the Flags are in `backend-flags.md` §4.

**Before you write** a feature that crosses a trust boundary, do the short threat model
(`security-threat-model-and-tests.md` §1–2), and add its security tests
(`security-threat-model-and-tests.md` §4) with the feature's own. Deny by default, fail closed, enforce
on the server, allow-list over block-list, least privilege. A missing control on a real boundary is a
defect; hardening against a threat the feature can't have is out of scope.

Code samples are sketches of the *pattern*, not drop-in files — names like
`Identity`, `OrderManager`, `envelope()` stand for the project's own types.

## Table of contents
- [A01 Broken Access Control](#a01-broken-access-control)
- [A02 Security Misconfiguration](#a02-security-misconfiguration)
- [A05 Injection](#a05-injection)
- [A06 Insecure Design](#a06-insecure-design)
- [A09 Security Logging & Alerting Failures](#a09-security-logging--alerting-failures)
- [A10 Mishandling of Exceptional Conditions](#a10-mishandling-of-exceptional-conditions)
- [API Security Top 10:2023](#api-security-top-102023)

---

## A01 Broken Access Control

- **Deny by default:** every route requires auth via `auth.middleware.ts` (API item 9). A public endpoint is an explicit, commented opt-out, never what you get by forgetting a dependency.
- **Object-level checks live in data access**, not the route: `repository.ts` scopes every query on an owned resource by the authenticated owner/tenant, or `repository.proxy.ts` layers the check on. The owner/tenant ID comes from the resolved identity, **never** from path, query, or body.
- **Function-level checks** are the scope guard in `manager.ts`'s guard chain (API item 17). Admin/back-office operations live under their own route group with their own scope, not behind a flag on a normal endpoint.
- Return `404` (not `403`) for another caller's resource when existence itself is sensitive, so IDs can't be enumerated. "Not yours" and "doesn't exist" are the same exception.
- Client-side route guards and hidden buttons are UX only; the server re-checks everything.
- **WebSocket endpoints authenticate during the handshake**, before they accept, and check `Origin` against the CORS allow-list: browsers don't apply CORS to WebSockets, so any site can open one with the user's cookies.

*Code per stack: A01 in the stack's file.*

**Outbound calls with a URL from input (SSRF), adapters, webhooks and deserializers** are in `security-integrations.md`.

## A02 Security Misconfiguration

- Environment-driven config with **secure defaults**: debug, verbose errors, and interactive docs are off unless `ENV=local`.
- Error responses go through `error-mapper.ts` + envelope (API items 5–6). Never put a raw stack trace, SQL error, or framework debug page on the wire. See `security-errors-logging.md` §6.
- Security headers are set once in gateway middleware (values in `security-headers-rate-limits.md` §4). CORS follows API item 18.
- Interactive docs (`/docs`, `/redoc`, `/openapi.json`, Swagger UI) are disabled or auth-gated outside local unless the API is deliberately public.
- No default credentials, sample accounts, or seeded admin users outside local.

*Code per stack: A02 in the stack's file.*

## A05 Injection

- **SQL is parameterized, always.** Dynamic *identifiers* (sort column, direction, table) are allow-listed through a `schema/` enum (API item 4) and mapped to real columns, never interpolated. `LIKE` input escapes `%`, `_`, and the escape character.
- **Never run input as code:** no `eval`, `exec` or `new Function` on anything derived from it.
- **Shell/OS:** avoid. If unavoidable, pass an argument array with no shell, and mark where options end so input can't be read as one: `--` before file arguments. In git, `--` means "paths follow", so a branch or commit goes after `--end-of-options` instead.
- **Encode output at the sink** (API item 19): HTML-escape for HTML, attribute-escape for attributes, header-safe for headers. Schema validation does not protect against injection.
- **Templates:** never build a template from input (server-side template injection). Input goes in as template *data*.
- **Untrusted input is deserialized** with data-only formats only (`security-integrations.md` A08).
- **XML is parsed with a hardened parser** — DTDs, external general and parameter entities, and XInclude disabled — or not accepted at all. This blocks XXE (file disclosure / SSRF) and entity-expansion DoS, and applies to XML hidden inside other formats (SVG, DOCX/XLSX, SAML). Per-stack config and CSV/spreadsheet formula injection: `security-uploads-parsing.md` §10.

*Code per stack: A05 in the stack's file.*

**Shell**
```python
# unsafe
subprocess.run(f"git log {ref}", shell=True)
# safe
subprocess.run(["git", "log", "--end-of-options", ref, "--"], check=True, timeout=30)
```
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

## A09 Security Logging & Alerting Failures

- Log security events with a correlation/request ID, using the shared event vocabulary in `security-errors-logging.md` §7. That covers authn success and failure, authz denials, validation failures on sensitive endpoints, privilege changes, admin actions, rejected webhooks, and rate-limit trips. Domain events (`events/`, Observer) are the natural hook for an audit trail.
- **Never log secrets or sensitive personal data** (API item 20 + the Environment Restrictions in `~/.claude/CLAUDE.md`). Mask using the masking rule. That includes exception messages.
- Use structured logging (fields), never string concatenation, so newlines and control characters in input can't forge log lines.
- Detection only works if something watches the logs. Record in the design which events should alert, even if alert wiring lives outside the repo.

```python
# unsafe
logger.info(f"login failed for {username} with password {password}")
# safe
logger.warning("authn.login.failure", extra={"actor": pseudonymize(username), "reason": "bad_credentials"})
# request_id is added automatically by the logging context (backend-logging.md §1)
```

## A10 Mishandling of Exceptional Conditions

- **Fail closed.** When a check can't complete (dependency down, unexpected value, parse failure, timeout), deny or hand off; never fall through to the permissive branch. Unknown codes or enum values from upstream systems mean "not allowed".
- Catch specific exceptions at the layer that can handle them, and let the rest reach `error-mapper.ts`. No bare `except:` / `catch {}` that swallows and continues.
- Writes that fail midway roll back through the unit of work. Never leave state partially applied.
- Every outbound call has a timeout. Retries are capped, use backoff, and only cover idempotent operations.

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

## API Security Top 10:2023

Most of these are covered by the API design conventions in
`backend-architecture.md`. The table shows where each one is covered, plus
the extra rule each needs.

| ID | Risk | Covered by | Additional rule |
|---|---|---|---|
| API1 | Broken Object Level Authorization (BOLA) | A01, API item 17 | Owner-scoped repository queries. An ID from the path is never sufficient on its own |
| API2 | Broken Authentication | A07, API item 9 | — |
| API3 | Broken Object Property Level Authorization | `schema/` + `responses/` | Separate request schemas per operation that reject unknown fields. `responses/` DTOs allow-list fields; an entity is never serialized directly. Privileged fields (`role`, `status`, `owner_id`, `balance`, `credit_limit`) can't be written through a general update |
| API4 | Unrestricted Resource Consumption | API items 3, 8 | Enforce a **maximum** page size (not just a default), body-size limits that also count chunked bodies and answer `413`, upload limits (`security-uploads-parsing.md` §3), timeouts, and bounds on expensive operations (exports, full-text search) |
| API5 | Broken Function Level Authorization | A01, API item 17 | Admin routes in a separate route group with their own scope. Never infer privilege from the URL alone |
| API6 | Unrestricted Access to Sensitive Business Flows | A06 | Flow-level limits on anything worth automating (OTP sends, payments, sign-ups, promo redemption): per-account and per-device caps, velocity checks |
| API7 | Server-Side Request Forgery | `security-integrations.md` A01 | — |
| API8 | Security Misconfiguration | A02, API item 18 | — |
| API9 | Improper Inventory Management | API items 2, 12 | Every live version and environment is known. Deprecated versions have a retirement date. No undocumented debug or test endpoints in non-local builds |
| API10 | Unsafe Consumption of APIs | `adapters/`, `security-integrations.md` | Third-party responses are untrusted input. Validate their shape in the adapter, timeout every call, require TLS, don't follow redirects blindly, and fail closed on unexpected values |

**API3 — mass assignment**
*Code per stack: API3 in the stack's file.*

**API4 — bounded collections and bodies**

*Code per stack: API4 in the stack's file.*
