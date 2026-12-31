# Security: React & Vite

Load for any page that renders user or model content, builds a URL or redirect, handles tokens or
cookies, or reads a `VITE_*` variable.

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
    - The CSP (`security-headers-rate-limits.md` §4) and XSS rules above matter more here, because a script on the page can read that cache.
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
