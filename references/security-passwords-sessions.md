# Security: Passwords, Sessions & Tokens

Load when the change stores or checks a password, or issues, refreshes, stores or ends a session or
token. The rules for checking a login or a JWT are in `security-auth-crypto.md` A07.

## Table of contents
- [1. Password Storage](#1-password-storage)
- [2. Sessions & Tokens](#2-sessions--tokens)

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
import asyncio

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
    return user

# service.py — Argon2 is slow on purpose, so it runs in a thread and not on the event loop
async def login(self, email: str, password: str) -> User:
    user = await asyncio.to_thread(verify_login, await self.users.get_by_email(email), password)
    if ph.check_needs_rehash(user.password_hash):
        new = await asyncio.to_thread(ph.hash, password)
        await self.users.replace_password_hash(user.id, old=user.password_hash, new=new)
    return user

# repository.py — an UPDATE, because `user` is detached and assigning to it saves nothing (backend-architecture.md).
# It matches the old hash too, so it can't undo a password change that happened in between.
async def replace_password_hash(self, user_id: UUID, old: str, new: str) -> None:
    await self.session.execute(update(User).where(User.id == user_id, User.password_hash == old).values(password_hash=new))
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
- A rehash assigned to the loaded user instead of saved, or saved without checking that the old hash is still there

## 2. Sessions & Tokens

**Choosing:**
- First-party web app (SPA + own API, same site): **server-side sessions**, with an opaque ID in an `HttpOnly` cookie.
- Third-party, mobile, or service-to-service clients: short-lived **JWT access tokens** plus rotating refresh tokens.

**Cookies:**
```
Set-Cookie: __Host-session=<opaque>; Path=/; Secure; HttpOnly; SameSite=Lax
```
- The `__Host-` prefix forces `Secure`, `Path=/`, and no `Domain`, so a sibling subdomain can't overwrite it.
- Use `SameSite=Strict` where cross-site navigation into a logged-in state isn't needed. With cookie auth, CSRF protection is still required (`security-react.md` §9).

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
