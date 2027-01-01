# Frontend: Folder Structure, Layering & Data/State

Vite + React + TypeScript. Covers folder structure, component layering,
routing (React Router 8 data mode), TanStack Query, Zod 4 + React Hook
Form, Zustand, and typing rules. For
styling see `frontend-styling.md`; for motion, `frontend-motion.md`; for tables and
drag-and-drop, `frontend-tables-dnd.md`; for app shell/settings/testing/naming,
`frontend-app-shell-and-quality.md`.

## 1. Folder Structure

Feature-based organization. Each feature owns its components, hooks, schemas, and store slice. Cross-cutting concerns live in a shared layer.

```
src/
  app/                  # router.tsx (React Router data mode, §2), providers, layout shell (AppShell)
  features/
    orders/
      components/       # feature-specific components
      hooks/             # useOrders, useCreateOrder (TanStack Query)
      schemas/           # Zod schemas + inferred types
      store.ts           # Zustand slice (UI-only state, if needed)
      columns.tsx         # TanStack Table column defs
      routes/            # route-level components for this feature
  components/ui/         # shadcn primitives (CLI-generated, never hand-edited)
  components/shared/     # cross-feature composed components (DataTable, AppShell, etc.)
  lib/                   # api client, query client, cn(), motion presets, confirmed-action hook
  stores/                # only for truly global Zustand stores
  types/                 # only cross-feature shared types
```

**Flags:**
- A feature importing another feature's internals directly (route/shared layer only)
- Hand-edited files inside `components/ui/`
- A schema/type duplicated outside its feature's `schemas/` folder instead of promoted to `types/`

---

## 2. Component Layering

Strict Route → Container → Presentational split, no exceptions for small features.

| Layer | Responsibility | Violations to flag |
|---|---|---|
| **Route** (`routes/`) | `useParams`/`useSearchParams` wiring, renders container, route-level suspense/error boundaries | Business logic, direct API calls, inline data transforms |
| **Container** | Calls TanStack Query hooks, Zustand selectors, handles loading/error states, passes plain props down | JSX-heavy markup instead of delegating; deep prop drilling instead of composition |
| **Presentational** | Pure rendering from props, local UI state only (`useState` for a toggle) | Importing `useQuery`/`useMutation`/Zustand stores; fetching data |

### Router: React Router 8, data mode

One router mode for every project: **data mode** — `createBrowserRouter` +
`<RouterProvider>`. `RouterProvider` comes from `react-router/dom` and the rest
from `react-router`; `react-router-dom` is gone. Version 8 needs React 19.2.7
and Node 22.22. A project on v7 uses the same code and moves when it can. Not declarative `<BrowserRouter>` mode (no `useBlocker`, no route
`ErrorBoundary`), and not framework mode (that's a full-stack setup; ours is a
Vite SPA talking to a separate API).

| Concern | Convention |
|---|---|
| Route tree | Defined once in `app/router.tsx`; each feature exports its route objects from `features/<feature>/routes/` and the app tree composes them |
| Data loading | **TanStack Query is the only data layer.** A route `loader` may *start* a query with `void queryClient.prefetchQuery(...)` and return `null`, so data starts loading before render — components still read through their query hooks. It never returns or awaits the promise: the router waits for a loader, so the old page would stay up until the data arrives, and a failure would go to the route's `ErrorBoundary` instead of the page's own error state (`frontend-app-shell-and-quality.md` §13). Loaders never return data that components read with `useLoaderData` |
| Mutations | Through `useMutation` hooks (§3), not route `action`s |
| Errors | Each route sets `ErrorBoundary` (route-level boundary, `frontend-app-shell-and-quality.md` §18) |
| Code splitting | Route modules use the router's `lazy`, not `React.lazy` (performance, `frontend-ux.md` §28). The module exports the page as `Component`. The root route sets `HydrateFallback` to the shell's skeleton, shown while the first route's module loads; on later clicks the old page stays, so `AppShell` shows a pending bar while `useNavigation().state` is `loading` |
| Leaving dirty forms | `useBlocker` (needs data mode) — see `frontend-ux.md` §25 |

```tsx
// app/router.tsx
export const router = createBrowserRouter([
  {
    path: '/',
    Component: AppShell,
    HydrateFallback: AppShellSkeleton,
    ErrorBoundary: RouteErrorBoundary,
    children: [
      {
        path: 'orders',
        lazy: () => import('@/features/orders/routes/OrdersRoute'),   // exports `Component`
        loader: () => { void queryClient.prefetchQuery(ordersQueryOptions.list()); return null; },  // started, not awaited
      },
    ],
  },
]);
```

**Flags:**
- `<BrowserRouter>`/`<Routes>` declarative mode, or imports from `react-router-dom`
- `useLoaderData` / route `action` used as a second data layer next to TanStack Query
- A `loader` that returns or awaits a query, which blocks the page and skips its skeleton and inline error
- A route with no `ErrorBoundary` (or no parent route providing one)
- Presentational component importing anything from `hooks/` or `lib/api`
- Bloated containers doing rendering work that belongs in presentational components
- Data-fetching hooks called outside containers/routes
- A presentational component that needs `QueryClientProvider` to render in isolation

---

## 3. TanStack Query

| Concern | Convention |
|---|---|
| Query keys | Centralized key factory per feature, never inline arrays |
| Hooks | One custom hook per query/mutation — never raw `useQuery`/`useMutation` in a container |
| HTTP client | **Axios**, single configured instance in `lib/api/client.ts` — never a second `axios.create()` or raw `axios.get()` scattered per feature |
| Interceptors | Request interceptor attaches auth token — with Microsoft SSO, fetched per request via MSAL `acquireTokenSilent` (`security-react.md` §9, the SSO exception); response interceptor handles a 401 (one refresh shared by every waiting request, one retry, then login) and turns every failure into an `ApiError` that keeps the envelope's `code`, `details` and request ID — centralized once, not duplicated per call |
| Fetch logic | Lives in `lib/api`/feature `api.ts`, called inside the hook, using the shared axios instance |
| Types | Inferred from Zod schema (`z.infer`), never hand-written duplicate interfaces |
| Response validation | **Mandatory** — every response parsed through its Zod schema at the `lib/api` boundary, which is also the one place that takes `data` out of the `{ data, meta, error }` envelope; `ZodError` on contract drift surfaces loudly, never swallowed |
| Defaults | Global `staleTime`/`gcTime`/`retry` set once on `QueryClient`; overridden per-hook only with a comment explaining why |
| Errors | Mutations surface errors via return value/`onError`; containers decide toast/inline display |
| dApps | wagmi hooks are TanStack Query hooks on the same `queryClient`; they follow this table's layering (feature hooks, called from containers), plus the chain rules in `contracts-dapp.md` §9 |

```ts
// lib/api/errors.ts
import { AxiosError } from 'axios';
import { z } from 'zod';

const ErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.array(z.unknown()).optional() }),
});

export class ApiError extends Error {
  constructor(
    readonly code: string,             // the envelope's error.code; screens branch on this, never on message
    message: string,
    readonly status?: number,          // undefined: no response arrived
    readonly details: unknown[] = [],  // a 422's fields, mapped onto the form with setError (§4)
    readonly requestId?: string,       // shown with the error, so a user can quote it
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function toApiError(error: AxiosError): ApiError {
  const { response } = error;
  if (!response) return new ApiError(error.code === 'ECONNABORTED' ? 'network.timeout' : 'network.unavailable', error.message);
  const requestId: string | undefined = response.headers['x-request-id'];
  const body = ErrorBody.safeParse(response.data);
  if (!body.success) return new ApiError(`http.${response.status}`, error.message, response.status, [], requestId);  // e.g. a proxy's HTML page
  const { code, message, details } = body.data.error;
  return new ApiError(code, message, response.status, details, requestId);
}

// lib/api/client.ts — single configured instance
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { getAuthToken, redirectToLogin, refreshAccessToken } from '@/lib/auth/session';
import { env } from '@/lib/env';
import { toApiError } from './errors';

export const apiClient = axios.create({
  baseURL: env.VITE_API_URL,
  timeout: 15_000,
});

apiClient.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One refresh for every request that got a 401: the API treats a second use of a refresh token as
// theft and ends the session (security-passwords-sessions.md §2). refreshAccessToken() must not use apiClient, or
// its own 401 would wait for itself. It resolves to false when the session is over, and rejects on a network error.
// A cookie session has nothing to refresh: resolve to false. With MSAL it is acquireTokenSilent with forceRefresh.
// The login call must not use apiClient either: its 401 means a wrong password, not an old token.
let refreshing: Promise<boolean> | null = null;
const refreshOnce = () => (refreshing ??= refreshAccessToken().finally(() => { refreshing = null; }));

apiClient.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const config = error.config as (InternalAxiosRequestConfig & { retried?: boolean }) | undefined;
    if (error.response?.status === 401 && config && !config.retried) {
      // A slow 401 can arrive after another request already refreshed: then only retry, with the newer token.
      // No token in memory isn't a newer one: after a reload, the refresh cookie still has to get it.
      const token = getAuthToken();
      const alreadyRefreshed = token !== null && config.headers.Authorization !== `Bearer ${token}`;
      if (alreadyRefreshed || (await refreshOnce().catch(() => Promise.reject(toApiError(error))))) {
        config.retried = true;         // a second 401 is an answer, not a stale token
        return apiClient(config);      // the request interceptor adds the new token
      }
      redirectToLogin();
    }
    return Promise.reject(toApiError(error));
  },
);

// lib/api/fetchJson.ts — T inferred from schema, single source of truth. Callers get `data`, never the envelope.
export async function fetchJson<T extends z.ZodType>(url: string, schema: T, config?: AxiosRequestConfig): Promise<z.infer<T>> {
  return (await fetchEnvelope(url, schema, z.unknown(), config)).data;
}

// for a list that also needs `meta` (total, next cursor)
export async function fetchEnvelope<T extends z.ZodType, M extends z.ZodType>(url: string, data: T, meta: M, config?: AxiosRequestConfig) {
  const envelope = z.object({ data: z.unknown(), meta: z.unknown() }).parse((await apiClient.get(url, config)).data);
  return { data: data.parse(envelope.data), meta: meta.parse(envelope.meta) };
}

// features/orders/queryKeys.ts
export const ordersKeys = {
  all: ['orders'] as const,
  list: () => [...ordersKeys.all, 'list'] as const,
  detail: (id: string) => [...ordersKeys.all, 'detail', id] as const,
};

// QueryClient defaults
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: 1 },
  },
});
```

**Flags:**
- Raw `useQuery`/`useMutation` outside a `hooks/` file
- Inline query key arrays
- A second axios instance created ad-hoc instead of importing the shared `apiClient`
- Auth header attached manually per-call instead of via the request interceptor
- A 401 handler that refreshes once per failed request, never retries, or can retry forever
- A 401 handler that does nothing when no token is in memory (after a reload, or with a cookie session)
- An error type that drops the envelope's `code`, `details` or request ID, or the envelope unwrapped in feature code
- `apiClient` response bypassing schema validation (`res.data as Order[]` casts)
- Missing cache invalidation on mutation `onSuccess`
- Per-call `staleTime` without justification comment

---

## 4. Zod & React Hook Form

| Concern | Convention |
|---|---|
| Version | **Zod 4** (`import { z } from 'zod'`) with `@hookform/resolvers` v5+. String formats are top-level (`z.uuid()`, `z.email()`, `z.url()`, `z.iso.datetime()`), unknown-key rejection is `z.strictObject({...})`, and custom messages use the `error` param — the Zod 3 forms (`z.string().uuid()`, `.strict()`, `message:`) are deprecated |
| Schema location | `schemas/`, one file per resource — separate input schemas from response schemas, never reused across the two |
| Input limits | Lengths, ranges and formats come from the Zod schema generated from the backend's committed spec (`testing.md` §4), never typed by hand. The `schemas/` file imports it and adds only what the spec can't say: messages, trimming, cross-field rules. No committed spec → write the limits by hand and say so in a comment |
| Trimming | Trim **before** the generated checks: `z.string().trim().pipe(Generated.shape.name)`. A `.trim()` added at the end runs after them, so `"   "` passes `.min(1)` |
| Types | Always from the schema — no hand-written interfaces. `z.infer` (the same as `z.output`) is what a submit handler gets; `z.input` is what the fields hold |
| Form setup | `useForm<z.input<typeof S>, unknown, z.output<typeof S>>({ resolver: zodResolver(S) })` always present. The two types differ as soon as a schema has `.default()`, `z.coerce` or a transform, and `useForm<z.infer<typeof S>>` then fails to compile |
| Business rules | Cross-field/domain validation lives in `.refine`/`.superRefine`, not imperative checks in `onSubmit` |
| Server errors | Mapped back onto RHF's `setError`, not raw toast dumps |
| Save/Update button | Disabled unless `formState.isDirty` |
| Long forms | **Sections first.** More than ~7 fields → titled sections on one page (`frontend-ux.md` §22, Chunking). **Wizard** only when the form has genuinely distinct stages: a later step depends on answers in an earlier one, steps may be completed at different times (save and resume), or it runs past ~4 sections. In a wizard, each step is validated via `trigger()` scoped to that step's fields before advancing, with a stepper showing "Step x of n" (`frontend-ux.md` §25) |
| Sections vs wizard unclear | **Ask the user** before building — it changes the component structure, so it's not worth guessing |

```ts
import { zCreateOrderBody } from '@/lib/api/generated/zod.gen'; // from the spec: types, lengths, ranges, formats

export const CreateOrderSchema = zCreateOrderBody
  .extend({ customerName: z.string().trim().pipe(zCreateOrderBody.shape.customerName) })
  .refine(data => !data.isGift || data.giftMessage, {
    error: 'Add a message for the gift',
    path: ['giftMessage'],
  });
export type CreateOrderInput = z.infer<typeof CreateOrderSchema>;
```

**Flags:**
- Hand-written `interface FormValues` instead of the schema's `z.input` / `z.output`
- Validation logic inline in `onSubmit` instead of in the schema
- Response schema imported into a form's `zodResolver`
- A length, range or format typed by hand in a form schema when the committed spec has it
- `.trim()` added after a generated schema's checks
- Submit button enabled regardless of dirty state, or gated only on `isSubmitting`
- A long form with neither sections nor steps
- A wizard for a form that fits on one page in sections (adds clicks and hides context), or a single page for a form whose later steps depend on earlier answers
- Zod 3 forms in new code: `z.string().uuid()`/`.email()`/`.url()`, `.strict()`, `message:` in refinements

---

## 5. Zustand

Scope: **UI-only state**. Never server data (that's Query's job). Table/filter/sort/pagination state lives in **URL search params**, not Zustand.

| Concern | Convention |
|---|---|
| Scope | One store per domain slice — no monolithic app-wide store |
| What belongs | Modal open/closed, drag state (unless local per `frontend-tables-dnd.md` §9), wizard step. **Row selection does not belong here** — see the TanStack Table section (local `RowSelectionState`, promoted to URL params if it must survive navigation) |
| Selectors | Always narrow (`useStore(s => s.isOpen)`), never the whole store object |
| Actions | Defined inside the store via `set`, never external mutation from components |
| Persistence | Only via explicit `persist` middleware when genuinely needed |

**Flags:**
- Server-fetched data stored in Zustand
- `useStore()` with no selector
- Direct `.setState()` calls from components instead of defined actions
- Filter/sort/pagination state in Zustand instead of URL params
- "God store" accumulating unrelated cross-feature state

---

## 6. Typing Rules

| Concern | Convention |
|---|---|
| `any` | Banned, including implicit `any` from missing param types. Use `unknown` + narrowing |
| Props | `type Props = { ... }` (house style — not `interface`; needed for variant unions, consistent with `z.infer` output) |
| Variants/status | Discriminated unions (`status: 'idle' \| 'loading' \| 'success' \| 'error'`) over multiple booleans that can contradict |
| Generics | Meaningful bounds, never `T = any` |
| Event handlers | Explicit types when extracted to named functions |
| Enums | `as const` object pattern over TS `enum` |

```ts
export const OrderStatus = { Pending: 'pending', Shipped: 'shipped', Delivered: 'delivered' } as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
```

**Flags:**
- `any` anywhere
- Mutually contradictory boolean flag combos instead of a discriminated union
- TS `enum` usage
- Untyped props inferred only from destructuring
