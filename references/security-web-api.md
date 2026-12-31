# Security: OWASP Top 10:2025 & API Security Top 10:2023

Web-application and HTTP-API security conventions, mapped onto the house
backend architecture (`backend-architecture.md`) with unsafe/safe code per
stack. Entry point and consolidated checklist: `security-owasp.md`.
Deeper treatment of passwords, sessions, uploads, headers/CSP, rate limits,
error handling, and logging: `security-topics.md`.

Code samples are sketches of the *pattern*, not drop-in files — names like
`Identity`, `OrderManager`, `envelope()` stand for the project's own types.

## Table of contents
1. [A01 Broken Access Control (incl. SSRF)](#a01-broken-access-control-incl-ssrf)
2. [A02 Security Misconfiguration](#a02-security-misconfiguration)
3. [A03 Software Supply Chain Failures](#a03-software-supply-chain-failures)
4. [A04 Cryptographic Failures](#a04-cryptographic-failures)
5. [A05 Injection](#a05-injection)
6. [A06 Insecure Design](#a06-insecure-design)
7. [A07 Authentication Failures](#a07-authentication-failures)
8. [A08 Software or Data Integrity Failures](#a08-software-or-data-integrity-failures)
9. [A09 Security Logging & Alerting Failures](#a09-security-logging--alerting-failures)
10. [A10 Mishandling of Exceptional Conditions](#a10-mishandling-of-exceptional-conditions)
11. [API Security Top 10:2023](#api-security-top-102023)

---

## A01 Broken Access Control (incl. SSRF)

- **Deny by default:** every route requires auth via `auth.middleware.ts` (API item 9). A public endpoint is an explicit, commented opt-out, never what you get by forgetting a dependency.
- **Object-level checks live in data access**, not the route: `repository.ts` scopes every query on an owned resource by the authenticated owner/tenant, or `repository.proxy.ts` layers the check on. The owner/tenant ID comes from the resolved identity, **never** from path, query, or body.
- **Function-level checks** are the scope guard in `manager.ts`'s guard chain (API item 17). Admin/back-office operations live under their own route group with their own scope, not behind a flag on a normal endpoint.
- Return `404` (not `403`) for another caller's resource when existence itself is sensitive, so IDs can't be enumerated. "Not yours" and "doesn't exist" are the same exception.
- Client-side route guards and hidden buttons are UX only; the server re-checks everything.

**FastAPI**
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

**Hono**
```ts
// gateway.ts — auth runs before any feature router is mounted
app.use('/api/v1/*', authMiddleware);
app.route('/api/v1/orders', ordersRoute);

// orders/route.ts
ordersRoute.get('/:id', requireScope('orders:read'), async (c) => {
  const caller = c.get('identity'); // set by authMiddleware, never parsed from the body
  return c.json(envelope(await manager.get(c.req.param('id'), caller)));
});
```

**ASP.NET Core / EF Core**
```csharp
// Program.cs — deny by default; endpoints opt out with [AllowAnonymous]
builder.Services.AddAuthorization(o =>
    o.FallbackPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());

// AppDbContext — tenant/owner scoping that no query can forget
public class AppDbContext(DbContextOptions<AppDbContext> options, ICurrentUser user) : DbContext(options)
{
    private readonly Guid _ownerId = user.Id;
    protected override void OnModelCreating(ModelBuilder b) =>
        b.Entity<Order>().HasQueryFilter(o => o.OwnerId == _ownerId);
}
// IgnoreQueryFilters() only in admin repositories, with a comment saying why
```

**Go (Gin) / sqlc**
```go
// query.sql — the owner scope is part of the query, not a check after it
-- name: GetOwnedOrder :one
SELECT * FROM customer_order WHERE public_id = $1 AND owner_id = $2;

// route.go — identity comes from middleware.Auth, never from the path, query or body
orders.GET("/:id", middleware.RequireScope("orders:read"), func(c *gin.Context) {
    id, err := uuid.Parse(c.Param("id"))
    if err != nil { c.Error(exceptions.OrderNotFound{}); return }
    order, err := h.manager.Get(c.Request.Context(), id, identity.From(c))
    if err != nil { c.Error(err); return }               // the error mapper renders the envelope
    c.JSON(http.StatusOK, envelope.Of(responses.FromOrder(order)))
})

// manager.go — "not yours" and "doesn't exist" are the same error
order, err := m.repo.GetOwnedOrder(ctx, sqlc.GetOwnedOrderParams{PublicID: id, OwnerID: caller.ID})
if errors.Is(err, pgx.ErrNoRows) { return nil, exceptions.OrderNotFound{} } // sql.ErrNoRows with database/sql
```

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
```go
// Go — same checks before the call, and a client that never follows redirects
client := &http.Client{Timeout: 10 * time.Second,
    CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
```
Validate-then-connect leaves a DNS-rebinding window. Where the threat is real (user-registered webhook URLs), connect to the IP you validated, or send egress through a proxy that enforces the same rules.

**Flags:**
- A route with no auth dependency and no comment explaining why it's public
- A repository query fetching an owned resource by ID alone
- Owner/tenant/user ID read from the request body or query string for authorization
- `403` vs `404` revealing whether another caller's resource exists
- `IgnoreQueryFilters()` outside an admin repository, or without a justification comment
- Outbound `httpx`/`fetch`/`HttpClient`/`http.Client` call with a caller-supplied URL and no host allow-list, or with redirects followed

---

## A02 Security Misconfiguration

- Environment-driven config with **secure defaults**: debug, verbose errors, and interactive docs are off unless `ENV=local`.
- Error responses go through `error-mapper.ts` + envelope (API items 5–6). Never put a raw stack trace, SQL error, or framework debug page on the wire. See `security-topics.md` §6.
- Security headers are set once in gateway middleware (values in `security-topics.md` §4). CORS follows API item 18.
- Interactive docs (`/docs`, `/redoc`, `/openapi.json`, Swagger UI) are disabled or auth-gated outside local unless the API is deliberately public.
- No default credentials, sample accounts, or seeded admin users outside local.

```python
# FastAPI — docs only in local. Middleware order: Starlette runs the LAST-registered
# middleware first, so register this before request_context, and CORS after it (backend-architecture.md, Stack-specific notes)
is_local = settings.env == "local"
app = FastAPI(
    debug=is_local,
    docs_url="/docs" if is_local else None,
    redoc_url=None,
    openapi_url="/openapi.json" if is_local else None,
)

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)  # defined once, see security-topics.md §4
    return response
```
```ts
// Hono — built-in middleware, configured once in gateway.ts
import { secureHeaders } from 'hono/secure-headers';
app.use('*', secureHeaders({ contentSecurityPolicy: CSP_DIRECTIVES }));
```
```csharp
// ASP.NET Core
if (app.Environment.IsDevelopment()) { app.MapOpenApi(); }   // dev only
else { app.UseExceptionHandler("/error"); app.UseHsts(); }
app.UseHttpsRedirection();
```
```go
// Gin — release mode and no debug routes outside local
if cfg.Env != "local" { gin.SetMode(gin.ReleaseMode) }
r := gin.New()                                        // not gin.Default(): its Logger/Recovery aren't the house ones
r.Use(middleware.SecurityHeaders(securityHeaders))    // values in security-topics.md §4
if cfg.Env == "local" {
    pprof.Register(r)                                 // gin-contrib/pprof, local only
    r.GET("/docs/*any", ginSwagger.WrapHandler(swaggerFiles.Handler))
}
```

**Flags:**
- `debug=True`, a developer exception page, or verbose errors not gated on environment
- Exception message / stack trace / SQL text returned in an error body
- Swagger/OpenAPI UI exposed unauthenticated in a non-local config
- No security-header middleware; CSP absent, or using `unsafe-inline`/`unsafe-eval` for scripts
- CORS `allow_origins=["*"]` together with `allow_credentials=True`

---

## A03 Software Supply Chain Failures

- **Lockfiles are committed** and CI installs from them, frozen:

| Stack | Lockfile | Frozen install | Audit |
|---|---|---|---|
| Python (uv) | `uv.lock` | `uv sync --frozen` | `pip-audit` (or `uv run pip-audit`) |
| Python (pip) | hashed `requirements.txt` | `pip install --require-hashes --only-binary :all: -r requirements.txt` | `pip-audit -r requirements.txt` |
| Node | `package-lock.json` / `pnpm-lock.yaml` | `npm ci` / `pnpm install --frozen-lockfile` | `npm audit --omit=dev` / `pnpm audit --prod` |
| .NET (incl. WPF) | `packages.lock.json` (`RestorePackagesWithLockFile`); for WPF also `.config/dotnet-tools.json` pinning `vpk` (`desktop-wpf.md` §9) | `dotnet restore --locked-mode`, `dotnet tool restore` | `dotnet list package --vulnerable --include-transitive` |
| Go | `go.sum` (+ `GOFLAGS=-mod=readonly` in CI) | `go mod download && go mod verify` | `govulncheck ./...` (reports only vulnerable code that's actually reachable) |
| Android (Gradle) | `gradle/verification-metadata.xml` (dependency verification) + version catalog + wrapper checksum (`distributionSha256Sum`) | `./gradlew --dependency-verification strict build` | OWASP `dependency-check` Gradle plugin, or the platform's dependency scanning (Dependabot / Renovate) |
| Flutter (pub) | `pubspec.lock` + `ios/Podfile.lock` (+ the Gradle row above for `android/`) | `flutter pub get --enforce-lockfile` | OSV-Scanner over `pubspec.lock`, or the platform's dependency scanning (Dependabot `pub` ecosystem); check the licence of every new package |
| Solidity (Foundry) | `lib/` git submodules pinned to release tags (the commit is recorded in the repo) + `remappings.txt` | `git submodule update --init --recursive` (never `forge update` in CI) | GitHub security advisories for each dependency (OpenZeppelin publishes them); Slither's dependency checks; an audit for anything new that holds value (`contracts-solidity.md` §2, §6) |
| ESP-IDF | `dependencies.lock` (component manager) + a pinned IDF version | `idf.py reconfigure` with the lockfile committed (fails on drift) | Espressif security advisories for the pinned IDF; the `esp-idf-sbom` tool (generate an SPDX SBOM for the project, then run its vulnerability `check` against it) |

- A new dependency is a decision, not a reflex. Prefer the stdlib or a package already present. Check that it's maintained and is the real name (typosquats such as `requets` or `python-dateutils`). Check its install scripts (`postinstall`) for Node.
- **Python installs use wheels only.** Installing a source distribution runs its build backend or `setup.py`. With uv, set `no-build = true` under `[tool.uv]` in `pyproject.toml`; with pip, pass `--only-binary :all:`, in Dockerfiles too. For a package that has no wheel, allow that one by name with a comment saying why: `no-binary-package = ["<name>"]` (uv) or `--no-binary <name>` (pip). The project itself and editable installs still build. This doesn't stop code that runs on import or from a `.pth` file, which a wheel can also carry, so the next rule applies as well.
- **New Python releases wait 7 days**, so a malicious upload has time to be reported and removed. With uv, set `exclude-newer = "7 days"` under `[tool.uv]`. Keep it in the project, not only in a user-level `uv.toml`: uv records it in `uv.lock`, and `uv sync --locked` fails wherever the setting differs. For an urgent security fix, exempt that one package with `exclude-newer-package = { <name> = false }` and a comment, and remove it once the release is 7 days old. With pip, pass `--uploaded-prior-to P7D` when choosing versions; older pip (26.0, for example) accepts only a date there.
- Pin base images and CI actions to a version or digest (`actions/checkout@<sha>`), never `latest`/`main`.
- Running the audit commands locally is part of reviewing any change that touches a manifest or lockfile.

**Flags:**
- A dependency added or bumped without the lockfile changing in the same commit
- Ranges loosened in a manifest (`*`, `latest`, `>=` with no upper bound)
- A known high/critical advisory left unaddressed without a comment
- CI using `npm install` / unfrozen sync instead of the frozen install
- Python: a uv project without `no-build` and `exclude-newer` in `[tool.uv]`; `pip install` in a Dockerfile or CI without `--only-binary :all:`; a wheel or release-age exception with no comment
- Go: a `replace` directive pointing at a local path or fork with no comment; `go.sum` entries deleted to "fix" a build
- Gradle: dependency verification off, or a repository added (`maven { url ... }`) without content filtering
- Solidity: a dependency on a branch or `master`; `forge update` run in CI; library code copied into `src/`
- pub: `pubspec.lock` not committed for an app; `dependency_overrides` with no comment; a git dependency without a `ref:` pinned to a commit

---

## A04 Cryptographic Failures

- **Passwords:** Argon2id (preferred) or bcrypt. Parameters and per-stack code are in `security-topics.md` §1.
- **Access-granting values** (reset tokens, API keys, session IDs, invite codes) come from a CSPRNG only.
- **Comparisons of secrets/signatures** are constant-time.
- **Encryption at rest** uses an authenticated mode (AES-256-GCM) via a vetted library or a platform feature (TDE, KMS envelope encryption with a **symmetric** key-encryption key). Keys come from `app/core/secrets.ts` / a secrets manager. Never write custom crypto.
- TLS on every hop that leaves the process, including service-to-service calls and DB connections (`sslmode=require`, `Encrypt=True`). Prefer **TLS 1.3**, and never pin a version, cipher or group list that drops TLS 1.3 or the hybrid post-quantum group `X25519MLKEM768`.
- **Post-quantum readiness and crypto-agility** (harvest-now-decrypt-later, algorithm ids in formats, algorithms stored with keys, the crypto inventory): `security-topics.md` §11.
- Sensitive data (card numbers, national IDs, credentials) is minimized: don't store what you don't need, mask on display, and keep it out of URLs, which end up in logs and history.

| Need | Python | TypeScript (Node) | .NET | Go |
|---|---|---|---|---|
| Random token | `secrets.token_urlsafe(32)` | `randomBytes(32).toString('base64url')` | `Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))` | `b := make([]byte, 32); rand.Read(b)` (`crypto/rand`) → `base64.RawURLEncoding.EncodeToString(b)` |
| Constant-time compare | `hmac.compare_digest(a.encode(), b.encode())` — bytes: a `str` with a non-ASCII character (a header can carry one) raises `TypeError` | `timingSafeEqual(a, b)` — equal-length `Buffer`s only; compare lengths first or compare digests | `CryptographicOperations.FixedTimeEquals(a, b)` | `subtle.ConstantTimeCompare(a, b) == 1`; `hmac.Equal` for MACs |
| AEAD encryption | `cryptography` `AESGCM` with a 32-byte key, random 12-byte nonce per message | `createCipheriv('aes-256-gcm', key, iv)` + `getAuthTag()` | `AesGcm` | `aes.NewCipher(key32)` + `cipher.NewGCM`, random nonce of `gcm.NonceSize()` bytes |
| Store a token for lookup | store `sha256(token)`, never the token | same | same | same |

```python
# unsafe
reset_token = str(random.randint(100000, 999999))  # guessable, not a CSPRNG
if provided == stored_token: ...                    # timing leak

# safe
reset_token = secrets.token_urlsafe(32)
store(token_hash=hashlib.sha256(reset_token.encode()).hexdigest(), expires_at=now + timedelta(minutes=15))
if not hmac.compare_digest(hashlib.sha256(provided.encode()).hexdigest(), row.token_hash): raise InvalidToken()
```

**Flags:**
- Hand-rolled crypto, ECB mode, static or reused IVs/nonces
- Passwords hashed with a fast hash (MD5/SHA-*), or encrypted reversibly
- `==` / `===` / `.Equals` / `bytes.Equal` on a token, HMAC, or API key
- `hmac.compare_digest` on `str` values from a request (a non-ASCII character raises `TypeError`, a 500)
- `random`, `Math.random`, `new Random()` or `math/rand` producing anything security-relevant
- Plaintext tokens stored where a hash would do
- Sensitive values in query strings or path segments
- TLS capped at 1.2, or a cipher/group list that excludes the hybrid PQ group; data keys wrapped with RSA/ECDH; AES-128 chosen for new encryption (`security-topics.md` §11)

---

## A05 Injection

- **SQL is parameterized, always.** Dynamic *identifiers* (sort column, direction, table) are allow-listed through a `schema/` enum (API item 4) and mapped to real columns, never interpolated. `LIKE` input escapes `%`, `_`, and the escape character.
- **Shell/OS:** avoid. If unavoidable, pass an argument array with no shell, and mark where options end so input can't be read as one: `--` before file arguments. In git, `--` means "paths follow", so a branch or commit goes after `--end-of-options` instead.
- **Encode output at the sink** (API item 19): HTML-escape for HTML, attribute-escape for attributes, header-safe for headers. Schema validation does not protect against injection.
- **Templates:** never build a template from input (server-side template injection). Input goes in as template *data*.
- **Untrusted input is deserialized** with data-only formats only (A08).
- **XML is parsed with a hardened parser** — DTDs, external general and parameter entities, and XInclude disabled — or not accepted at all. This blocks XXE (file disclosure / SSRF) and entity-expansion DoS, and applies to XML hidden inside other formats (SVG, DOCX/XLSX, SAML). Per-stack config and CSV/spreadsheet formula injection: `security-topics.md` §10.

**SQL**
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
```ts
// Hono + Drizzle
// unsafe
await db.execute(sql.raw(`select * from orders where ref = '${ref}'`));
// safe — builder, or the sql tag (interpolations become bound parameters)
await db.select().from(orders).where(eq(orders.ref, ref));
await db.execute(sql`select * from orders where ref = ${ref}`);
```
```csharp
// EF Core
// unsafe
ctx.Orders.FromSqlRaw($"SELECT * FROM Orders WHERE Ref = '{reference}'");
// safe — LINQ, or FromSql with an interpolated FormattableString (becomes parameters)
ctx.Orders.Where(o => o.Ref == reference);
ctx.Orders.FromSql($"SELECT * FROM Orders WHERE Ref = {reference}");
```
```go
// Go — sqlc turns query.sql into parameterized calls
// unsafe
db.QueryContext(ctx, fmt.Sprintf("SELECT * FROM card WHERE customer_id = '%s'", customerID))
// safe
q.ListCardsByCustomer(ctx, customerID)  // -- name: ListCardsByCustomer :many ... WHERE customer_id = $1
db.QueryContext(ctx, "SELECT * FROM card WHERE customer_id = $1", customerID)
// dynamic sort — sqlc can't splice identifiers: one query per allowed sort, chosen by a schema/ enum
```

**Shell**
```python
# unsafe
subprocess.run(f"git log {ref}", shell=True)
# safe
subprocess.run(["git", "log", "--end-of-options", ref, "--"], check=True, timeout=30)
```
```go
// unsafe: exec.Command("sh", "-c", "git log "+ref)
cmd := exec.CommandContext(ctx, "git", "log", "--end-of-options", ref, "--")  // argument list, no shell; ctx carries the timeout
```

**Flags:**
- Any string-built query, even with "trusted" or "already validated" input
- `ORDER BY` / column / table name taken from a request param without an allow-list
- `sql.raw()`, `FromSqlRaw`/`ExecuteSqlRaw`, `text()`, or Go `Query`/`Exec` built with f-strings, concatenation or `fmt.Sprintf`
- `shell=True`, `child_process.exec`, `exec.Command("sh", "-c", …)`, `eval`, `exec`, or `new Function` on anything derived from input
- A template string compiled from input (`Template(user_text)`, `Environment().from_string(user_text)`)
- An XML parser on untrusted input left at defaults (DTD/external entities enabled), or XML accepted where JSON would do
- A CSV/XLSX export built from user data without neutralizing leading `= + - @` (formula injection — `security-topics.md` §10)

---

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

---

## A07 Authentication Failures

- Auth is centralized in `auth.middleware.ts` (API item 9). Features never parse credentials themselves.
- **JWT:** pin the expected algorithm(s) as an allow-list from config (never taken from the token), reject `none`, and verify signature, `exp`, `nbf`, `iss`, and `aud` on every request. Keep clock skew small. Access tokens are short-lived. Refresh tokens rotate on use, and a reused refresh token revokes the whole family (`security-topics.md` §2).
- **Credential endpoints** (login, OTP, reset) get strict per-account *and* per-IP limits (`security-topics.md` §5). They return generic errors: "invalid credentials", never "user not found".
- **Recovery** never reveals whether an account exists. Reset tokens are single-use, short-lived, and stored hashed (A04).
- **MFA:** for sensitive operations, step up to MFA even inside an existing session.
- **Post-quantum:** RS256/ES256 tokens are fine for now: they're short-lived and verified in real time. When the IdP or your own issuer moves to ML-DSA (RFC 9964), adding it is a change to the config allow-list, with old and new accepted side by side during the rollout (`security-topics.md` §11).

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
```ts
// Hono — jose
const { payload } = await jwtVerify(token, JWKS, {
  algorithms: env.JWT_ALGORITHMS, issuer: env.JWT_ISSUER, audience: env.JWT_AUDIENCE, clockTolerance: 30,
});
```
```csharp
// ASP.NET Core
o.TokenValidationParameters = new TokenValidationParameters {
    ValidateIssuer = true, ValidIssuer = cfg.Issuer,
    ValidateAudience = true, ValidAudience = cfg.Audience,
    ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30),
    ValidAlgorithms = cfg.Algorithms, // allow-list from config, e.g. [SecurityAlgorithms.RsaSha256]
};
```
```go
// Go — golang-jwt/jwt/v5 in middleware.Auth; keyFunc picks the JWKS key by kid
var claims jwt.RegisteredClaims
token, err := jwt.ParseWithClaims(raw, &claims, keyFunc,
    jwt.WithValidMethods(cfg.JWTAlgorithms), // allow-list from config, e.g. []string{"RS256"}
    jwt.WithIssuer(cfg.JWTIssuer),
    jwt.WithAudience(cfg.JWTAudience),
    jwt.WithExpirationRequired(),
    jwt.WithLeeway(30*time.Second),
)
if err != nil || !token.Valid { c.Error(exceptions.Unauthenticated{}); c.Abort(); return }
```

**Flags:**
- Signature verification disabled, algorithms not pinned, or audience/issuer unchecked
- Different error messages, status codes, or timings for "unknown user" vs "wrong password"
- Auth cookies missing `HttpOnly`/`Secure`/`SameSite`
- No rate limit on a credential-checking endpoint
- Reset/OTP tokens that are reusable, long-lived, or stored in plaintext

### OAuth / OIDC flows

When the app implements an OAuth/OIDC flow itself (not merely validating a
bearer token — that's the JWT rules above), the *flow* has its own failure
modes. ASVS 5.0 V10 is the depth reference.

- **`redirect_uri`: exact-string match against a pre-registered allow-list.** No `startsWith`, no regex, no wildcard subdomain/path — each is a bypass. The allow-list contains no `localhost`, loopback, link-local (`169.254/16`), or internal hosts, or the flow becomes an SSRF/token-leak primitive.
- **`state`: cryptographically random, single-use, bound to the session**, and verified on callback. The same control covers any account-linking endpoint (linking without `state` is CSRF that attaches the victim's account to the attacker).
- **PKCE on every authorization-code flow** (public clients especially): require `code_challenge` at authorize and validate `code_verifier` at the token endpoint. For OIDC, generate and validate `nonce` in the ID token — together these stop authorization-code injection.
- **Scopes:** validate the requested `scope` against what the client is registered for and what the user consented to; issue only approved scopes, never echo back a broadened set.
- **Token type:** a resource API accepts an **access token**, not an ID token. Validate `token_type`/`aud`; reject an ID token presented as authorization.
- **Multi-tenant:** bind the issuer to the tenant and reject a code/token minted for another tenant. Don't accept tenant A's authorization code at tenant B's callback.
- **Token transport:** tokens never travel in a URL query/fragment (they leak via `Referer` and history). Storage follows `security-topics.md` §9 (memory or `HttpOnly` cookie, never web storage).

**Flags:**
- `redirect_uri` matched with `startsWith`/regex/wildcard, or an allow-list containing localhost/internal hosts
- `state` absent, reused, or not session-bound; account-linking endpoint with no `state`
- No PKCE enforcement at the token endpoint; OIDC `nonce` not validated
- Requested `scope` not checked against registration/consent
- A protected API accepting an ID token where an access token is required
- A token placed in a redirect URL's query or fragment

---

## A08 Software or Data Integrity Failures

- **Inbound webhooks/callbacks:** before acting on the payload, verify the HMAC signature over the **raw** body (constant-time), require a timestamp within a short window (≤5 min), and reject delivery IDs already seen.
- **No unsafe deserializers** on untrusted data (table below).
- **Frontend third-party scripts** are pinned with Subresource Integrity, or self-hosted.
- **Artifacts the app consumes** (plugins, model files, data bundles) come from a trusted source with an integrity check.

```python
async def receive_webhook(request: Request) -> None:
    body = await request.body()  # raw bytes, not re-serialized JSON
    ts, sig = request.headers["X-Timestamp"], request.headers["X-Signature"]
    if abs(time.time() - int(ts)) > 300:
        raise WebhookRejected("stale")
    expected = hmac.new(settings.webhook_secret, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), sig.encode()):  # bytes: a non-ASCII str raises TypeError
        raise WebhookRejected("signature")
    event = WebhookEvent.model_validate_json(body)
    if not await deliveries.mark_seen(event.delivery_id):  # unique insert; False if already present
        return  # replay — acknowledge, don't reprocess
```
```go
func (h *Handler) receive(c *gin.Context) {
    body, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20)) // raw bytes, bounded
    if err != nil { c.Error(exceptions.WebhookRejected{Reason: "body"}); return }
    tsHeader := c.GetHeader("X-Timestamp")
    ts, err := strconv.ParseInt(tsHeader, 10, 64)
    if age := time.Since(time.Unix(ts, 0)); err != nil || age > 5*time.Minute || age < -5*time.Minute {
        c.Error(exceptions.WebhookRejected{Reason: "stale"}); return
    }
    mac := hmac.New(sha256.New, h.secret)
    mac.Write([]byte(tsHeader + "."))
    mac.Write(body)
    if !hmac.Equal([]byte(hex.EncodeToString(mac.Sum(nil))), []byte(c.GetHeader("X-Signature"))) {
        c.Error(exceptions.WebhookRejected{Reason: "signature"}); return
    }
    var ev schema.WebhookEvent
    if err := json.Unmarshal(body, &ev); err != nil { c.Error(exceptions.WebhookRejected{Reason: "payload"}); return }
    if fresh, err := h.deliveries.MarkSeen(c.Request.Context(), ev.DeliveryID); err != nil || !fresh {
        if err != nil { c.Error(err); return }
        c.Status(http.StatusOK); return // replay — acknowledge, don't reprocess
    }
    // ... act on ev
}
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
- Any unsafe deserializer reachable from input
- A CDN `<script>` with no `integrity` attribute or no pinned version

---

## A09 Security Logging & Alerting Failures

- Log security events with a correlation/request ID, using the shared event vocabulary in `security-topics.md` §7. That covers authn success and failure, authz denials, validation failures on sensitive endpoints, privilege changes, admin actions, rejected webhooks, and rate-limit trips. Domain events (`events/`, Observer) are the natural hook for an audit trail.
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

---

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

---

## API Security Top 10:2023

Most of these are covered by the API design conventions in
`backend-architecture.md`. The table shows where each one is covered, plus
the extra rule each needs.

| ID | Risk | Covered by | Additional rule |
|---|---|---|---|
| API1 | Broken Object Level Authorization (BOLA) | A01, API item 17 | Owner-scoped repository queries. An ID from the path is never sufficient on its own |
| API2 | Broken Authentication | A07, API item 9 | — |
| API3 | Broken Object Property Level Authorization | `schema/` + `responses/` | Separate request schemas per operation that reject unknown fields. `responses/` DTOs allow-list fields; an entity is never serialized directly. Privileged fields (`role`, `status`, `owner_id`, `balance`, `credit_limit`) can't be written through a general update |
| API4 | Unrestricted Resource Consumption | API items 3, 8 | Enforce a **maximum** page size (not just a default), body-size limits, upload limits (`security-topics.md` §3), timeouts, and bounds on expensive operations (exports, full-text search) |
| API5 | Broken Function Level Authorization | A01, API item 17 | Admin routes in a separate route group with their own scope. Never infer privilege from the URL alone |
| API6 | Unrestricted Access to Sensitive Business Flows | A06 | Flow-level limits on anything worth automating (OTP sends, payments, sign-ups, promo redemption): per-account and per-device caps, velocity checks |
| API7 | Server-Side Request Forgery | A01 (SSRF) | — |
| API8 | Security Misconfiguration | A02, API item 18 | — |
| API9 | Improper Inventory Management | API items 2, 12 | Every live version and environment is known. Deprecated versions have a retirement date. No undocumented debug or test endpoints in non-local builds |
| API10 | Unsafe Consumption of APIs | `adapters/` | Third-party responses are untrusted input. Validate their shape in the adapter, timeout every call, require TLS, don't follow redirects blindly, and fail closed on unexpected values |

**API3 — mass assignment**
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
```ts
// Zod 4 — z.strictObject rejects unknown keys (replaces the deprecated .strict())
const OrderUpdate = z.strictObject({
  shippingAddress: Address.optional(),
  notes: z.string().max(500).optional(),
});
```
```csharp
// EF Core — bind to a request DTO, never the entity. System.Text.Json ignores unknown
// members by default, so disallow them explicitly (per type, or globally in JsonSerializerOptions)
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OrderUpdateRequest(AddressDto? ShippingAddress, [MaxLength(500)] string? Notes);
// unsafe: ctx.Update(requestBodyAsOrderEntity);
```
```go
// Gin — one request struct per operation; ShouldBindJSON ignores unknown fields unless this is set once in main.go
binding.EnableDecoderDisallowUnknownFields = true
type OrderUpdate struct {
    ShippingAddress *Address `json:"shipping_address"`
    Notes           *string  `json:"notes" binding:"omitempty,max=500"`
    // no Status, OwnerID, Total: they change only through their own flows
}
```

**API4 — bounded collections and bodies**

FastAPI and uvicorn have no body limit. Add a pure-ASGI middleware just inside request context: refuse a too-large `Content-Length` before reading anything, count streamed bytes for chunked uploads (no `Content-Length`), and answer `413`.
```python
@router.get("/orders")
async def list_orders(limit: int = Query(20, ge=1, le=100), cursor: str | None = None): ...

# app/core/http/middleware/body_limit.py
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from app.core.http.envelope import error_envelope   # security-topics.md §6

class BodyTooLarge(HTTPException):
    """A Starlette HTTPException: FastAPI turns anything else raised while it reads a body into a 400."""
    def __init__(self) -> None:
        super().__init__(status_code=413, detail="Request body too large.")

class BodyLimitMiddleware:
    def __init__(self, app, max_bytes: int = 1024 * 1024) -> None:
        self.app, self.max_bytes = app, max_bytes

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > self.max_bytes:
            body = error_envelope("payload_too_large", "Request body too large.", scope["state"]["request_id"])
            return await JSONResponse(body, status_code=413)(scope, receive, send)
        received = 0

        async def counted():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > self.max_bytes:
                raise BodyTooLarge()   # answered as 413 by FastAPI's HTTPException handler
            return message

        await self.app(scope, counted, send)
```
```ts
const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().optional() });
import { bodyLimit } from 'hono/body-limit';
app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024 }));
```
```csharp
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_048_576);
```
```go
type ListQuery struct {
    Limit  int    `form:"limit,default=20" binding:"min=1,max=100"`
    Cursor string `form:"cursor"`
}
// gateway.go — body limit for every route
r.Use(func(c *gin.Context) { c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20); c.Next() })
```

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
