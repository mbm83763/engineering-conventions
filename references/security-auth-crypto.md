# Security: Cryptography & Authentication (A04, A07)

Load when the change touches login, tokens, OAuth/OIDC, encryption, hashing, signatures or key
storage. The stack's JWT code is under "Security code" in its own file (`backend-fastapi-setup.md`,
`backend-hono-setup.md`, `backend-aspnet-setup.md`, `backend-go-setup.md`). Password storage and sessions: `security-passwords-sessions.md`.

## Table of contents
- [A04 Cryptographic Failures](#a04-cryptographic-failures)
- [A07 Authentication Failures](#a07-authentication-failures)

---

## A04 Cryptographic Failures

- **Passwords:** Argon2id (preferred) or bcrypt. Parameters and per-stack code are in `security-passwords-sessions.md` §1.
- **Access-granting values** (reset tokens, API keys, session IDs, invite codes) come from a CSPRNG only.
- **Comparisons of secrets/signatures** are constant-time.
- **Encryption at rest** uses an authenticated mode (AES-256-GCM) via a vetted library or a platform feature (TDE, KMS envelope encryption with a **symmetric** key-encryption key). Keys come from `app/core/secrets.ts` / a secrets manager. Never write custom crypto.
- TLS on every hop that leaves the process, including service-to-service calls and DB connections (`sslmode=require`, `Encrypt=True`). Prefer **TLS 1.3**, and never pin a version, cipher or group list that drops TLS 1.3 or the hybrid post-quantum group `X25519MLKEM768`.
- **Post-quantum readiness and crypto-agility** (harvest-now-decrypt-later, algorithm ids in formats, algorithms stored with keys, the crypto inventory): `security-post-quantum.md` §11.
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
- TLS capped at 1.2, or a cipher/group list that excludes the hybrid PQ group; data keys wrapped with RSA/ECDH; AES-128 chosen for new encryption (`security-post-quantum.md` §11)

## A07 Authentication Failures

- Auth is centralized in `auth.middleware.ts` (API item 9). Features never parse credentials themselves.
- **JWT:** pin the expected algorithm(s) as an allow-list from config (never taken from the token), reject `none`, and verify signature, `exp`, `nbf`, `iss`, and `aud` on every request. Keep clock skew small. Access tokens are short-lived. Refresh tokens rotate on use, and a reused refresh token revokes the whole family (`security-passwords-sessions.md` §2).
- **Credential endpoints** (login, OTP, reset) get strict per-account *and* per-IP limits (`security-headers-rate-limits.md` §5). They return generic errors: "invalid credentials", never "user not found".
- **Recovery** never reveals whether an account exists. Reset tokens are single-use, short-lived, and stored hashed (A04).
- **MFA:** for sensitive operations, step up to MFA even inside an existing session.
- **Post-quantum:** RS256/ES256 tokens are fine for now: they're short-lived and verified in real time. When the IdP or your own issuer moves to ML-DSA (RFC 9964), adding it is a change to the config allow-list, with old and new accepted side by side during the rollout (`security-post-quantum.md` §11).

*Code per stack: A07 in the stack's file.*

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
- **Token transport:** tokens never travel in a URL query/fragment (they leak via `Referer` and history). Storage follows `security-react.md` §9 (memory or `HttpOnly` cookie, never web storage).

**Flags:**
- `redirect_uri` matched with `startsWith`/regex/wildcard, or an allow-list containing localhost/internal hosts
- `state` absent, reused, or not session-bound; account-linking endpoint with no `state`
- No PKCE enforcement at the token endpoint; OIDC `nonce` not validated
- Requested `scope` not checked against registration/consent
- A protected API accepting an ID token where an access token is required
- A token placed in a redirect URL's query or fragment
