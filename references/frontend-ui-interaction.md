# Frontend: Styling, Motion, Drag-and-Drop & Tables

Vite + React + TypeScript. Covers Tailwind v4 + shadcn/design tokens, typography & contrast,
visual direction, repeated cards, Motion, dnd-kit, and TanStack Table. For UX laws,
accessibility and performance see `frontend-ux.md`. For folder structure/data-layer see
`frontend-data-layer.md`; for app shell/settings/testing/naming see
`frontend-app-shell-and-quality.md`.

## 7. Styling, shadcn & Design Tokens

| Concern           | Convention                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cn()`            | Always used to merge classNames — no string concatenation                                                                                                                                                                                                                                                                                                 |
| Variants          | `cva()` co-located with the component, no `if`-chains choosing classNames                                                                                                                                                                                                                                                                                 |
| shadcn primitives | Never hand-edited — extend via wrapper `cva`, or regenerate via CLI                                                                                                                                                                                                                                                                                       |
| Inline styles     | Banned except for genuinely dynamic values Tailwind can't express (computed width, drag transforms)                                                                                                                                                                                                                                                       |
| Tailwind version  | **v4, CSS-first.** Installed with the `@tailwindcss/vite` plugin; configuration lives in `globals.css` (`@import "tailwindcss"`, `@theme`, `@custom-variant`, `@plugin`). There is no `tailwind.config.ts`                                                                                                                                                |
| Design tokens     | Semantic CSS variables on `:root` (`--brand`, `--success`, `--warning`) in **OKLCH**, with a `.dark` override for every token, exposed to Tailwind through `@theme inline` (`--color-brand: var(--brand)` → `bg-brand`, `text-brand`, `bg-brand/50`). This is the shadcn/ui v4 layout. Components never hardcode colors or branch on `dark:` per instance |
| Dark mode         | `@custom-variant dark (&:is(.dark *));` so the `.dark` class on `<html>` (§12) drives it                                                                                                                                                                                                                                                                  |
| New tokens        | Added in all three places together: `:root`, `.dark`, and `@theme inline`                                                                                                                                                                                                                                                                                 |

```css
/* globals.css */
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));

:root {
  --brand: oklch(0.55 0.2 262);
  --brand-foreground: oklch(1 0 0);      /* text on it: contrast.mjs checks every X-foreground on X */
  --success: oklch(0.53 0.14 150);
  --success-foreground: oklch(1 0 0);
}
.dark {
  --brand: oklch(0.72 0.15 262);
  --brand-foreground: oklch(0.17 0.02 262);
  --success: oklch(0.74 0.15 150);
  --success-foreground: oklch(0.17 0.02 150);
}

@theme inline {
  --color-brand: var(--brand);
  --color-brand-foreground: var(--brand-foreground);
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
}
```

### Typography & Contrast

| Concern          | Convention                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Body text        | `text-base` (16px) with ~1.5 line-height (Tailwind's `text-base` default)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Minimum size     | `text-xs` (12px) is the floor, and only for metadata, captions and badges — never body copy or form input text. Compact table density may drop cell text to `text-sm` (14px), no lower                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Scale            | Sizes come from the Tailwind type scale only, which is rem-based so browser zoom works. No `text-[13px]`-style arbitrary values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Line length      | Prose blocks capped with `max-w-prose` (~65 characters)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Monospace        | `font-mono` only for values people copy: user-facing IDs, hashes, commands, code. Never for labels, timestamps, metrics or decoration. A mono family counts toward the 2-family limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Changing numbers | `tabular-nums` on any number that updates in place or sits in a column: timers, counters, prices, progress, and numeric table cells. Proportional digits make neighbours jitter. This replaces reaching for `font-mono`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Contrast         | ≥ **4.5:1** for normal text, ≥ **3:1** for large text (≥ 24px, or ≥ 18.66px bold), borders that identify a control (`--input`) and focus rings (`--ring`) (WCAG 1.4.3 / 1.4.11). The decorative `--border` on dividers and cards isn't held to 3:1. Checked for every foreground/background token pair in **both** light and `.dark` — `muted-foreground` on `muted`/`background` is the usual failure. **Proof:** `node <this skill>/scripts/contrast.mjs src/globals.css` prints every pair's ratio in both modes, names the colour tokens no pair covers, and exits 1 on a failure or when it found nothing to check. Add `--pair success:background` for a semantic colour used as text. Stock shadcn neutral fails `muted-foreground` on `muted` (4.34:1) and `--input` (1.26:1), so fix those tokens when adopting it |

### Visual Direction

Each product records **one** visual direction, as a short comment block at the
top of `globals.css` (or `docs/design.md` if it needs more than a few lines):

- **Palette** — the brand + semantic tokens (§7 above); no colors outside them
- **Type** — one font pairing, max 2 families (§28 in `frontend-ux.md`)
- **Radius & density** — the `--radius` value and default table density (§12)

Default when nothing is specified: **clean enterprise** — neutral surfaces, one
brand accent, shadcn default radius, flat surfaces with borders rather than
heavy shadows. Deviation is a product decision, noted in that comment block.

**Anti-patterns:** neon or oversaturated accents, heavy decorative gradients,
glassmorphism/blur on data-dense screens, more than one accent color competing
for primary emphasis, mixing visual styles (flat with skeuomorphic) in one product.

### Repeated Cards

For a grid or list of similar records, such as projects, deployments or
customers. Tabular data stays in `DataTable` (§10), which keeps its inline row
actions and context menu.

| Concern      | Convention                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Surface      | Neutral `Card` in every state. Status color never fills or tints the card, its border or its header                                                                                                                |
| Status       | A dot plus one word ("Ready", "Failed"), colored from a semantic token. The dot is `aria-hidden`; the word carries the meaning (§22). Fixed-width pills (§10) are for table columns                                |
| Main content | The latest meaningful change: what changed, where and when, readable without opening the card. A deployment shows its commit message, branch and time. A chart appears only if it drives a decision on that screen |
| Actions      | Every action sits in one `DropdownMenu`, opened from an icon button with a `Tooltip` and `aria-label` (§24). No other buttons or action icons on the card. Destructive items go last (§22)                         |

**Flags:**

- Conditional className concatenation instead of `cva`/`cn`
- Direct edits inside `components/ui/*.tsx`
- Hardcoded hex/rgb colors, or `style={{}}` for something Tailwind covers
- Per-component manual `dark:` color variant instead of token flip
- New CSS variable not mapped in `@theme inline`, or missing its `.dark` override
- A `tailwind.config.*` file or `@config` directive (Tailwind v3 style) in a v4 project
- HSL triplets (`221 83% 53%`) or `hsl(var(--x) / <alpha-value>)` in new tokens instead of OKLCH values
- Arbitrary pixel values where the spacing scale has an equivalent step
- Arbitrary font sizes (`text-[13px]`), body copy below `text-base`, or any text below `text-xs`
- A token pair that fails contrast in light or dark mode
- No recorded visual direction, or colors/fonts/radius outside it
- Any visual-direction anti-pattern above without a noted product decision
- `font-mono` on text people don't copy
- A number that updates in place, or a numeric column, without `tabular-nums`
- A repeated card filled or tinted with status color, or showing status as a pill
- A repeated card that leads with a chart and doesn't show its latest change
- Inline action icons on a repeated card, or more than one action menu

---

## 8. Motion

Centralized presets in `lib/motion.ts` — components import, never redefine.

| Concern             | Convention                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Should it animate?  | Decided by how often people see it. **Keyboard-triggered actions never animate** (shortcuts, the command palette, arrow-key navigation, focus jumps). Things seen 100+ times a day (route changes inside the app, tab switches, list rows) don't animate. Things seen tens of times a day (hover, frequent toggles) get the smallest version: colour or opacity only, ≤ 150 ms. Occasional surfaces (dialogs, drawers, toasts) get standard motion. Rare first-time moments (onboarding, a first success) can carry delight |
| Purpose             | Motion explains a change — something entering, leaving, moving, or how two things relate (a row sliding out on delete, a panel growing from its trigger). No decorative or looping animation; no 0 ms jumps on elements that change position                                                                                                                                                                                                                                                                                |
| Presets             | Named reusable `Variants` (`fadeIn`, `slideUp`, `staggerContainer`, `staggerItem`)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Transitions         | Shared `transitions` object — no magic duration numbers                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Easing              | Two custom curves, defined once as CSS variables in `globals.css` and mirrored in `lib/motion.ts`. **`--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)`** is for anything entering **or exiting**. **`--ease-in-out` `cubic-bezier(0.77, 0, 0.175, 1)`** is for things moving or morphing on screen. Plain `ease` is for hover and colour changes, and `linear` only for constant progress. **Never `ease-in` on UI:** it starts slow at the exact moment the user is watching. The built-in `ease-out` is too weak              |
| Timing by context   | `micro` 100–150 ms (hover, press, toggle); tooltips and small popovers 125–200 ms; dropdowns and selects 150–250 ms; `enter` 200–300 ms; `exit` shorter than its `enter`; large panels/drawers/page transitions ≤ 400 ms. Toasts keep Sonner's own timing                                                                                                                                                                                                                                                                   |
| Physicality         | Nothing grows from nothing: start from `scale(0.95)`–`scale(0.97)` with `opacity: 0`, never `scale(0)`. Popovers, dropdowns and tooltips scale from their trigger (shadcn's `origin-(--radix-…-transform-origin)` classes, kept when restyling). Dialogs stay centred. Pressable elements give feedback on press: `active:scale-[0.97]` with a `transition-transform` of about 150 ms on `--ease-out`                                                                                                                       |
| Interruptions       | An animation always starts from where the element is now, never from where the previous one would have ended. State changes on the click, and the animation only shows it: clicks are never disabled, ignored or queued while something animates. For UI that can be re-triggered quickly (toggles, toasts, menus), use CSS transitions or Motion values, which retarget mid-flight. CSS keyframes restart from zero. Gestures use springs, which keep their velocity                                                       |
| Animated properties | Only `transform` and `opacity`. Size or position changes use Motion's `layout` prop — never animate `width`, `height`, `top`, `left` or `margin`. List the properties that transition; never `transition: all` or Tailwind's `transition-all`                                                                                                                                                                                                                                                                               |
| Frame budget        | No `setState` per frame in `pointermove`, `scroll`, drag or `requestAnimationFrame` handlers: write to `ref.current.style.transform` or a Motion value. Set `transform` on the element that moves, never through a CSS variable on its parent, which recalculates every descendant each frame. `will-change: transform` goes only on an element where a one-pixel shift or dropped frames have been seen, never on `*` or large containers. Animated `blur()` stays under 20px; 2–5px is enough to soften a crossfade       |
| Data surfaces       | Tables, charts, numbers and dashboards don't animate on mount or refetch. They animate only to show a real change in value after a user action                                                                                                                                                                                                                                                                                                                                                                              |
| Stagger             | 30–80 ms between items and ≤ 300 ms in total, for a group's entrance only. Stagger never blocks interaction                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Hover               | Hover motion only for fine pointers, because touch fires a hover on tap that then sticks (tablets are in scope, §20). Tailwind v4's `hover:` variant already applies only under `(hover: hover)`; hand-written `:hover` CSS goes inside `@media (hover: hover) and (pointer: fine)`                                                                                                                                                                                                                                         |
| Tooltips            | One `TooltipProvider` at the app root, so once one tooltip has opened, its neighbours open without the delay (Radix `skipDelayDuration`)                                                                                                                                                                                                                                                                                                                                                                                    |
| Reduced motion      | `useReducedMotion()` respected, presets have a safe fallback. Reduced means fewer and gentler, not none: keep opacity and colour changes that aid understanding, and drop movement, scaling and parallax                                                                                                                                                                                                                                                                                                                    |
| `AnimatePresence`   | Wraps only the minimal exiting subtree, never entire page trees                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

```css
/* globals.css */
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
}
```

```ts
// lib/motion.ts: the same curves for Motion
export const ease = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
} as const;
export const transitions = {
  default: { type: "spring", stiffness: 300, damping: 30 },
  micro: { duration: 0.12, ease: ease.out },
  enter: { duration: 0.25, ease: ease.out },
  exit: { duration: 0.18, ease: ease.out },
  move: { duration: 0.3, ease: ease.inOut },
} as const;
export const slideUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: transitions.enter },
  exit: { opacity: 0, y: 12, transition: transitions.exit },
};
```

**Flags:**

- Inline `animate={{}}` duplicating an existing preset
- Magic transition numbers, or one duration used for every kind of motion
- `ease-in` / `easeIn` on any UI transition, or the built-in `ease-out` where `--ease-out` belongs
- Motion on a keyboard-triggered action, or on a surface seen 100+ times a day
- `scale(0)` as a start state; a popover or dropdown scaling from its centre instead of its trigger
- A button or menu disabled, or a click ignored, until an animation finishes; an animation that jumps or restarts when triggered again mid-flight
- Animating `width`/`height`/`top`/`left`/`margin` instead of `transform` or the `layout` prop
- `transition: all` or `transition-all`
- `setState` inside a per-frame handler; a moving element's `transform` driven by a CSS variable set on its parent; blanket `will-change`
- Tables, charts or numbers that re-animate on every mount or refetch
- Ungated hand-written `:hover` motion
- Exit slower than enter, or any UI transition over 400 ms
- Decorative or looping motion that doesn't explain a change
- `AnimatePresence` over-wrapping
- No reduced-motion fallback on large/vestibular-heavy animations

---

## 9. dnd-kit

Drag state (`activeId`, `overId`) is **local component state**, scoped to the component owning `DndContext` — never global.

| Order type                                                                                         | Where it lives                 | On drop                                         |
| -------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------- |
| **Persisted** (task list, kanban position, priority — domain property, meaningful after tab close) | Query cache is source of truth | `useMutation` with optimistic update + rollback |
| **Local-only** (client-side grouping/preview, no backend concept of order)                         | Component-local state only     | No mutation, just local reorder                 |

Tell: _does this list have a meaningful order after closing and reopening the tab?_ Yes → persisted. No → local-only.

| Concern              | Convention                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| Sensors              | `useSensors` at `DndContext` level, `PointerSensor` + `KeyboardSensor` always (keyboard drag is not optional) |
| Shared sensor config | Extracted to `lib/dnd/sensors.ts` if reused across features                                                   |
| Collision detection  | Explicit strategy chosen per use case, documented with a comment                                              |

**Flags:**

- Reordered list persisted only in dnd-kit local state after drop (reverts on refetch) when it should be a domain property
- Missing `KeyboardSensor`
- Reorder mutation without optimistic update/rollback
- Unexamined default collision detection on complex nested targets

---

## 10. TanStack Table

| Concern               | Convention                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| State source          | `sorting`/`columnFilters`/`pagination` synced to/from `useSearchParams` via a Zod-validated parser                                                                                                                                                                                                                                              |
| Server vs client ops  | Explicit `manualPagination`/`manualSorting`/`manualFiltering` when server-driven; client-side row models only for small, fully-loaded datasets                                                                                                                                                                                                  |
| Column defs           | `ColumnDef<T>` typed from the Zod-inferred model, in feature's `columns.tsx`                                                                                                                                                                                                                                                                    |
| Cell rendering        | Complex cells extracted to named components, not inline JSX blobs                                                                                                                                                                                                                                                                               |
| Row selection         | First column is a checkbox — drives a bulk actions toolbar (assign, delete, mark read/unread) that enables only when `selectedRows.length > 0`. State lives in local `RowSelectionState` (`useState`); promoted to URL params only if selection must survive navigation. Never Zustand — avoids two "correct" places to look for the same state |
| Reusable shell        | Generic `<DataTable<T>>` (pagination, empty/loading/error states, toolbar slot) — features supply `columns` + `data` only                                                                                                                                                                                                                       |
| Column reordering     | Draggable headers via dnd-kit                                                                                                                                                                                                                                                                                                                   |
| Filter row            | Below the header row, one control per filterable column, state flows into URL params                                                                                                                                                                                                                                                            |
| Date range filter     | Two-month side-by-side calendar (`numberOfMonths={2}`) — single-month range pickers not accepted                                                                                                                                                                                                                                                |
| Height                | Table fills remaining viewport height, body scrolls internally — page itself doesn't scroll past it                                                                                                                                                                                                                                             |
| Pagination            | Always present, server-side                                                                                                                                                                                                                                                                                                                     |
| Persisted preferences | Row height (cozy/compact) and column order persist across sessions, with a **"Reset to default"** control inside the column display/visibility selector                                                                                                                                                                                         |
| Row click             | Opens details — **modal** for small/flat payloads, **dedicated page with tabs** (grouped sections) for large/nested payloads. Document the choice per resource                                                                                                                                                                                  |
| Row actions           | Inline buttons **and** context menu, both driven from a single shared `rowActions` config — inline stays for fast access; context menu is the fallback for wide tables                                                                                                                                                                          |
| Pills/badges          | Uniform fixed width (not `w-fit`) so columns don't jitter                                                                                                                                                                                                                                                                                       |

```ts
const TableParamsSchema = z.object({
  // .catch, not .default: anyone can edit the URL, and ?page=abc should open page 1, not an error
  page: z.coerce.number().int().min(1).catch(1),
  sortBy: z.enum(["createdAt", "status", "total"]).catch("createdAt"),
  sortDir: z.enum(["asc", "desc"]).catch("desc"),
  status: z.string().optional(),
});

const orderRowActions: RowAction<Order>[] = [
  { label: "Edit", icon: Pencil, onClick: (row) => {} },
  { label: "Delete", icon: Trash, destructive: true, onClick: (row) => {} },
];
```

**Flags:**

- Sorting/filtering/pagination state in local `useState` instead of URL params (row selection is the one exception — local state is correct there per the convention above)
- Server-side pagination missing `manualPagination: true`
- `ColumnDef<any>` or untyped columns
- Inline JSX cell logic beyond a couple lines
- Reimplemented pagination/toolbar chrome instead of the shared `DataTable`
- Persisted row-height/column-order with no reset control
- Single-month date filter
- Row action present inline but missing from context menu, or vice versa
- Badge/pill width left to content
