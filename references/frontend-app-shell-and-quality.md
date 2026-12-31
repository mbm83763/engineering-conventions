# Frontend: App Shell, Settings, Quality & Conventions

Vite + React + TypeScript. Covers app shell, settings, loading states,
notifications, the destructive-action confirmation pattern, landing page
layout, testing, error boundaries, naming, responsive scope, and the
full cross-cutting review checklist. For folder structure/data-layer see
`frontend-data-layer.md`; for styling see `frontend-styling.md`; for
motion, `frontend-motion.md`; for tables and drag-and-drop, `frontend-tables-dnd.md`.

## Table of contents
11. [App Shell](#11-app-shell)
12. [Settings](#12-settings)
13. [Loading States](#13-loading-states)
14. [Notifications](#14-notifications)
15. [Destructive Actions & Confirmed Mutations](#15-destructive-actions--confirmed-mutations)
16. [Landing Page](#16-landing-page)
17. [Testing](#17-testing)
18. [Error Boundaries](#18-error-boundaries)
19. [Naming & File Conventions](#19-naming--file-conventions)
20. [Responsive Scope](#20-responsive-scope)
- [General Review Flags (Cross-Cutting)](#general-review-flags-cross-cutting)

---

## 11. App Shell

- Persistent sidebar navigation + main content area, defined once in `app/AppShell.tsx` — routes render inside it
- Sidebar footer: user avatar + name, pinned to bottom, opens a menu with **Settings** + **Sign Out**
- Settings live in a single `SettingsSheet`/`SettingsPage`, not scattered

## 12. Settings

| Setting | Storage |
|---|---|
| Light/dark theme | `localStorage` + class on `<html>`, respects `prefers-color-scheme` as initial default, applied before the first paint to avoid a flash: a small same-origin script in `<head>` (`<script src="/theme.js"></script>` from `public/`), because the CSP blocks inline scripts (`security-headers-rate-limits.md` §4) |
| Color palette | Same persistence pattern; new palettes are additional CSS variable sets (styling section) |
| Table row height (cozy/compact) | Persisted preference read by the shared `DataTable` shell — density variant via `cva`, not duplicated components |

**Flag:** any of these three implemented as one-off local state that resets on refresh.

## 13. Loading States

Skeletons are mandatory for any data-dependent view — tables, cards, detail panels — matching the real layout's shape, co-located with what they mirror (`OrderRowSkeleton` next to `OrderRow`).

A skeleton of the wrong size is a layout shift with extra steps:
- **Prefer the real component in a loading state** (`<OrderRow loading />`), so padding and gaps can't drift. A separate skeleton component uses the same spacing classes.
- **Size each text bar to the line's full `line-height`**, not to its font size. A 14px bar for 14px/20px text is 6px short on every line.
- **Include every line the typical item has**, optional ones too (description, tags).
- **Render as many rows as the page size**, not a fixed three.

**Flag:** bare spinners, blank space, or skeleton shapes that don't match loaded content (layout jump): wrong row count, bars sized to font size, or a missing optional line.

## 14. Notifications

Sonner only, for all toast notifications. Position: top-right or bottom-right — pick one project-wide and stay consistent.

| Concern | Convention |
|---|---|
| Mounting | Exactly one `<Toaster />`, at the app root and outside any dialog or portal container. A second Toaster shows every toast twice. One inside a dialog or a `transform`ed ancestor is clipped or sits behind the overlay |
| Theme | Pass the app's resolved theme (`theme={resolvedTheme}` from the §12 theme store). Sonner defaults to `light` and otherwise ignores `.dark` |
| Firing | From the event handler or the mutation's `onSuccess`/`onError` (`frontend-data-layer.md` §3), never from a `useEffect`, which StrictMode double-invokes in development. When a toast may fire twice, pass a stable `id` so the second call updates it |
| Async work | `toast.promise(promise, { loading, success, error })` for work the user waits on. The promise must always settle, or the loading toast stays forever |
| Styling | Through the Toaster's `toastOptions.classNames` with the app's tokens, never by editing Sonner's CSS. Toasts are fixed overlays and never take space in the page flow |

**Flags:** more than one `<Toaster />`, or one inside a dialog; a Toaster with no theme wired; `toast()` called inside a `useEffect`; a `toast.promise` whose promise can hang.

## 15. Destructive Actions & Confirmed Mutations

Two different patterns depending on the action's reversibility/risk:

| Action | Pattern |
|---|---|
| **Save** (create/plain edit, non-destructive) | **Sent at once** — no `AlertDialog`, no countdown. Dirty-check gates the button (see Zod & RHF section in `frontend-data-layer.md`). For an edit, the success toast offers **Undo**, which saves the previous values again |
| **Update** (edits to existing records with downstream impact) | `AlertDialog` **+** Sonner grace period (two-stage, see below) |
| **Delete** | `AlertDialog` **+** Sonner grace period (two-stage, see below). When the API can restore the record (soft delete), send it at once with **Undo** instead, as for Save: nothing is then waiting in the browser |

A countdown never delays a Save: the user believes it is saved, and closing the page in those seconds would lose their work.

**Two-stage pattern (Update / Delete):**

1. **Confirmation** — `AlertDialog` asks for explicit intent before proceeding (shadcn `AlertDialog`, never browser `confirm()`)
2. **Grace period** — on confirm, mutation does not fire immediately. A Sonner toast stays up for 4–5 s with **Cancel**. Optimistic UI applies immediately (e.g. row visually removed)
3. **Commit** — time runs out without cancel → mutation fires. Cancelled → toast dismisses, optimistic UI rolls back, mutation never sent. **Leaving commits too:** switching tab, closing the page or closing the toast sends the mutation at once, because the user has already confirmed it

The shared `useConfirmedAction` hook drives both. The timer is its own, not the toast's: Sonner pauses a toast while it is hovered or the tab is hidden, and drops its callback when the page goes away.

```ts
// lib/confirmedAction.ts
const waiting = new Set<() => void>();
const commitAll = () => [...waiting].forEach((commit) => commit());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') commitAll(); });
window.addEventListener('pagehide', commitAll);

export function startGracePeriod({ toastLabel, seconds = 4, onStart, onConfirm, onCancel }: GracePeriodOptions) {
  const settle = (then?: () => void) => {
    if (!waiting.delete(commit)) return;   // already committed or cancelled: exactly one of them runs
    clearTimeout(timer);
    toast.dismiss(id);
    then?.();
  };
  const commit = () => settle(onConfirm);
  waiting.add(commit);
  onStart?.();                             // the optimistic change
  const timer = setTimeout(commit, seconds * 1000);
  const id = toast(toastLabel, {
    duration: Infinity,
    action: { label: 'Cancel', onClick: () => settle(onCancel) },
    onDismiss: commit,                     // swiped away or closed
  });
}

export function useConfirmedAction() {
  return function confirm({ dialogTitle, dialogDescription, ...grace }: ConfirmedActionOptions) {
    openAlertDialog({ title: dialogTitle, description: dialogDescription, onConfirm: () => startGracePeriod(grace) });
  };
}
```

```ts
// Save — sent at once, undone by saving the previous values
saveOrder.mutate(data, {
  onSuccess: () => toast.success('Order saved', { action: { label: 'Undo', onClick: () => saveOrder.mutate(previous) } }),
});

// Delete — AlertDialog + grace period
confirm({
  dialogTitle: 'Delete this order?',
  dialogDescription: 'You can cancel for a few seconds. After that it can\'t be undone.',
  toastLabel: 'Deleting order…',
  onStart: () => hideRow(id),
  onCancel: () => showRow(id),
  onConfirm: () => deleteOrder.mutate(id, { onError: () => showRow(id) }),
});
```

The request behind `onConfirm` must outlive the page: `apiClient.delete(url, { adapter: 'fetch', fetchOptions: { keepalive: true } })` (axios's default adapter is cancelled on unload; a keepalive body is limited to 64 KiB). The access token must already be in memory by then, since nothing asynchronous finishes in a page that is closing.

**Flags:**
- `AlertDialog` used before a plain Save (adds friction to a non-destructive action)
- Update/Delete mutation firing straight from `AlertDialog` confirm, skipping the Sonner grace period
- Sonner countdown used on Update/Delete without the preceding `AlertDialog`
- A Save held back by a countdown, or a grace period timed by the toast (`onAutoClose`), which loses the mutation when the page closes
- A confirmed mutation that isn't sent when the tab is hidden or closed, or sent without `keepalive`
- Countdown/dialog logic duplicated per feature instead of the shared hook
- Optimistic UI applied only after countdown completes instead of at confirm-time
- Missing rollback on cancel

## 16. Landing Page

Fixed two-column layout: hero text/messaging on the **left**, Microsoft SSO sign-in on the **right** — consistent across all projects. Deviation requires explicit design sign-off noted in the component.

Sign-in uses `@azure/msal-browser` (`lib/auth/msal.ts`). MSAL's token cache in `sessionStorage` is the one allowed exception to the no-tokens-in-web-storage rule — the setup, the per-request `acquireTokenSilent` interceptor, and the limits of the exception are in `security-react.md` §9.

## 17. Testing

Mirrors the backend's "every service method needs a unit test" stance, adapted per layer.

| Layer | What's tested | Tooling / notes |
|---|---|---|
| **Hooks** (`useOrders`, `useCreateOrder`) | Query/mutation behavior — success, error, cache invalidation — with a mocked API layer (MSW preferred over mocking the axios instance directly) | Vitest + `@testing-library/react`'s `renderHook` |
| **Presentational components** | Render from props, snapshot-free assertion on visible output and interaction callbacks fired | Vitest + React Testing Library, no `QueryClientProvider` needed (that's the point of the layering) |
| **Containers** | Thin — usually not unit tested in isolation beyond "does it call the right hook and pass props through"; heavier coverage via integration tests instead | |
| **Schemas** (Zod) | Valid input passes, invalid input fails with the expected `.refine` message | Plain Vitest, no rendering |
| **Utils/lib** (`cn`, `fetchJson`, `useConfirmedAction`) | Full coverage — these are shared across every feature, bugs here are systemic | |
| **E2E** | Critical flows only (sign-in, create/edit/delete a record, table filter+paginate) | Playwright, run against a real or mocked backend depending on CI stage |
| **Accessibility** | Each E2E critical flow's key screens scanned for WCAG 2.2 AA violations; JSX linted for a11y | `@axe-core/playwright` inside the E2E specs (fail on serious/critical), `eslint-plugin-jsx-a11y` in lint — see `frontend-ux.md` §27 |
| **Visual regression** | The key screens of each critical flow and the worst-case data dev route, at tablet and desktop widths, light and dark | Playwright `toHaveScreenshot()` in the pinned Playwright Docker image, baselines reviewed like code — `testing.md` §8 |
| **Contract** | API types generated from the backend's committed OpenAPI spec; each Zod response schema pinned to them so a contract change fails `tsc`; form input schemas generated from the same spec | `openapi-typescript` and a Zod generator, drift-checked in `check` — `testing.md` §4 |
| **Smoke** | Shell loads with no console errors, sign-in renders, one authenticated page shows data | Playwright tests tagged `@smoke`, read-only — `testing.md` §3 |
| **Performance** | Core Web Vitals and the main-chunk size budget | Lighthouse CI nightly against `vite preview` — `testing.md` §6, targets in `frontend-ux.md` §28 |
| **Worst-case data** | Every component that renders user data (rows, cards, avatars, badges, counts) is tested with the values in `templates/worst-case-data.md`. Copy the values the feature needs into `src/test/fixtures/worst-case.ts`. Assert that text is escaped, plurals and empty states read correctly, and initials don't break on emoji. Check layout by eye on one dev route that renders the worst case | Vitest + React Testing Library for the assertions. Layout is a visual check at tablet and desktop widths, and in dark mode |

**Flags:**
- A custom hook with fetch/mutation logic and no test
- Response schema with no invalid-input test case
- Shared `lib/` utility (used by 3+ features) without coverage
- Snapshot tests used as a substitute for asserting actual behavior
- A component rendering user data that was only ever tested with tidy demo values

## 18. Error Boundaries

Both route-level and feature-level — not just Query's `isError` state, which only covers data-fetch failures, not render-time crashes.

| Level | Scope | Behavior |
|---|---|---|
| **Route-level** | The route's `ErrorBoundary` in the React Router data-mode config (`frontend-data-layer.md` §2), set on each route or inherited from a parent route | Catches unhandled render errors anywhere in that route; shows a full-page fallback with a "Reload" action, logs to error tracking |
| **Feature-level** | Wraps risky/isolated subtrees within a page (e.g. a chart, a third-party embed, a complex table) that shouldn't take down the whole page if they crash | Shows a localized fallback (`"Couldn't load this section"` + retry), rest of the page stays interactive |

Query-level `isError` (see TanStack Query section in `frontend-data-layer.md`) handles *expected* failures (4xx/5xx, validation). Error boundaries handle *unexpected* ones (a bug in render logic, a third-party library throwing). Both are required — one doesn't substitute for the other.

**Flags:**
- A route with no error boundary — an unhandled render error blanks the whole app instead of just that route
- A single top-level boundary wrapping the entire app with no route/feature granularity (any crash anywhere kills the whole session)
- Query errors handled only via a boundary instead of `isError`/`onError` (loses the ability to show inline retry UI)

## 19. Naming & File Conventions

| Item | Convention |
|---|---|
| Components | `PascalCase.tsx` (`OrderRow.tsx`, `DataTable.tsx`) |
| Hooks | `useCamelCase.ts` (`useOrders.ts`, `useConfirmedAction.ts`) |
| Schemas | `kebab-case.schema.ts` or `resource.schema.ts` (`order.schema.ts`) |
| Utils/lib files | `camelCase.ts` (`fetchJson.ts`, `cn.ts`) |
| Barrel exports (`index.ts`) | **Allowed** — each feature folder and `components/shared/` may export via `index.ts` for cleaner imports; keep barrels shallow (re-export only, no logic) to avoid circular-import footguns |
| Test files | Co-located, `ComponentName.test.tsx` / `useHookName.test.ts`, next to the file under test |

**Flags:**
- A hook not prefixed with `use`
- A component file not in `PascalCase`
- Logic (not just re-exports) written inside a barrel `index.ts`
- Deeply nested barrel chains (barrel importing another barrel importing another) that make circular imports hard to trace

## 20. Responsive Scope

Supported range: **tablet to full-size monitor**. Mobile viewport support is explicitly out of scope — no mobile-first breakpoints, no mobile nav drawer/hamburger pattern, no touch-specific interaction fallbacks.

- Sidebar (section 11) stays persistent/visible at all supported widths — no collapse-to-icon-only or off-canvas sheet behavior is required by default
- **Zoom still gets there.** At 400% zoom a 1280 px window is 320 CSS px wide, and WCAG 2.2 AA (1.4.10) wants that usable (`frontend-ux.md` §27). Below `md` the layout is therefore plain, not designed: one column, the sidebar unpinned and stacked above the content, nothing wider than the window except a table inside its own scroll box
- Tailwind breakpoints used: `md:` and up as the practical floor; `sm:`/base mobile styles aren't a design target and shouldn't be built out speculatively
- If a project later needs mobile support, that's a scope change requiring explicit sign-off — not something to build "just in case" by default

**Flag:** time spent building mobile-specific layouts/components when not explicitly scoped in for that project.

---

## General Review Flags (Cross-Cutting)

- `any` anywhere, including implicit
- Business logic in a presentational component or a route component
- Server data stored in Zustand
- Query hooks called outside `hooks/` files
- API responses not validated through Zod at the fetch boundary
- Form submit enabled without a dirty-state check
- Update/Delete with no `AlertDialog` + grace-period pattern; Save gated behind an unnecessary `AlertDialog`
- Row selection state kept in Zustand instead of local state / URL params
- Missing skeleton states on data-dependent views
- Hardcoded colors instead of design tokens
- `interface` used for component props instead of `type`
- TS `enum` instead of `as const` pattern
- Table state persisted in local state instead of URL params
- dnd-kit reorder not synced to server when the domain model has an `order`/`position` field
- Route without an error boundary
- Mobile-specific layout work on a project scoped tablet-and-up only
- More than one primary (`default`) button competing in a region, or more than 3 visible toolbar actions with no overflow
- Field errors shown only in a toast, placeholders used as labels, or status shown by colour alone
- Blank/"No data" empty states, icon-only buttons with no tooltip, or targets under 24 × 24 px
- A flow that ends with no confirmation or landing spot, or an error state with no recovery action
- Missing visible focus indicator, text/token contrast below 4.5:1 (3:1 for large text and UI borders), or a `<div onClick>` standing in for a button
- `<img>` without dimensions, eagerly-bundled routes, or animated `width`/`height` instead of `transform`/`layout`
- Arbitrary font sizes or body text below 16px; no recorded visual direction (`frontend-styling.md` §7)
- `font-mono` on text people don't copy, or a repeated card with a status-colored surface, inline action icons, or no latest change (`frontend-styling.md` §7)
- Any other UX, accessibility or performance flag in `frontend-ux.md` §21–29
- Any frontend security flag in `security-react.md` §9 (unsanitized `dangerouslySetInnerHTML`, secrets in `VITE_*`, tokens in web storage, missing CSRF on cookie auth, unchecked redirect params)
