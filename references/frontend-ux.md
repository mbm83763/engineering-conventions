# Frontend: UX, Accessibility & Performance

Vite + React + TypeScript. §21–26 turn the 30 laws from
[lawsofux.com](https://lawsofux.com/) into house conventions for this stack.
Each law gets the site's one-line definition, what it means here, and review
**Flags**. §27–29 cover accessibility, performance, and search/content/onboarding.
Where an existing convention already satisfies a law, this file points to it
instead of restating it. Typography, contrast and visual direction live in
`frontend-styling.md` §7, animation rules in `frontend-motion.md` §8. For tables see `frontend-tables-dnd.md`; for
shell, loading states, confirmations and responsive scope see
`frontend-app-shell-and-quality.md`; for forms see `frontend-data-layer.md`.

These are guidelines for judgment, not pixel rules. When a law conflicts with
an explicit house convention, the convention wins (e.g. inline row actions
**and** a context menu deliberately duplicate each other, despite Occam's Razor).

## Table of contents
21. [Decisions & Choices](#21-decisions--choices) — Hick's Law, Choice Overload, Occam's Razor, Pareto Principle, Tesler's Law
22. [Memory & Attention](#22-memory--attention) — Miller's Law, Chunking, Working Memory, Cognitive Load, Selective Attention, Serial Position Effect, Von Restorff Effect
23. [Grouping (Gestalt)](#23-grouping-gestalt) — Law of Proximity, Law of Common Region, Law of Similarity, Law of Uniform Connectedness, Law of Prägnanz
24. [Familiarity & Expectations](#24-familiarity--expectations) — Jakob's Law, Mental Model, Paradox of the Active User, Postel's Law
25. [Speed, Targets & Progress](#25-speed-targets--progress) — Doherty Threshold, Fitts's Law, Flow, Parkinson's Law, Goal-Gradient Effect, Zeigarnik Effect
26. [Perception & Emotion](#26-perception--emotion) — Aesthetic-Usability Effect, Peak-End Rule, Cognitive Bias
27. [Accessibility](#27-accessibility)
28. [Performance](#28-performance)
29. [Search, Content & Onboarding](#29-search-content--onboarding)
- [Coverage Map](#coverage-map)

---

## 21. Decisions & Choices

| Law | Definition | Convention |
|---|---|---|
| **Hick's Law** | Decision time grows with the number and complexity of choices | Toolbars and page headers show **≤ 3 visible actions**; the rest go in a `DropdownMenu` "More" overflow. Repeated cards keep every action in one menu (`frontend-styling.md` §7). Pick lists over ~10 options use a searchable `Combobox` (shadcn `Command` + `Popover`), not a long `Select`. Sidebar nav is grouped under section labels once it passes ~7 items |
| **Choice Overload** | Too many options overwhelm | Every choice that has a sensible default ships with it preselected. `DataTable` shows a curated default column set; the rest are opt-in through the column visibility selector |
| **Occam's Razor** | Prefer the option with the fewest assumptions | No decorative element, setting, or toggle without a job. One way to do each task, except where a house convention deliberately provides two (row actions inline + context menu) |
| **Pareto Principle** | ~80% of effects come from ~20% of causes | The few most frequent actions per screen get the prime placement (inline, visible); rare ones go in menus. Those same frequent flows are the E2E "critical flows" (`frontend-app-shell-and-quality.md` §17) |
| **Tesler's Law** | Some complexity can't be removed, only moved | Move complexity into the system, not onto the user: derive what can be derived (totals, statuses, slugs), fill defaults from context (current user, today, last-used value), let the server do the calculation. Shared hooks (`useConfirmedAction`) absorb interaction complexity once |

**Flags:**
- More than 3 primary-level actions in one toolbar/header with no overflow menu
- A plain `Select` with a long, unsearchable option list
- A form field with an obvious default left empty
- A user-facing setting or toggle added "for flexibility" with no concrete use case
- The user asked to type or calculate something the system already knows

---

## 22. Memory & Attention

| Law | Definition | Convention |
|---|---|---|
| **Miller's Law** | Working memory holds ~7 ± 2 items | Use it as a grouping heuristic, not a hard cap: forms with more than ~7 fields split into labelled sections; nav, tabs and segmented controls stay in that range or get grouped |
| **Chunking** | Break information into meaningful groups | Long forms use titled sections (a `Card` or a heading + `Separator` per group); a wizard only for genuinely distinct stages, and ask when unclear (`frontend-data-layer.md` §4). Long identifiers display in chunks (`ORD-2026-0042`, grouped phone/account numbers). Large detail payloads use the tabbed detail page (`frontend-tables-dnd.md` §10 row click) |
| **Working Memory** | Temporarily holds information needed for a task | Never make users carry information between screens: detail pages keep the record's name and status in a sticky header across tabs; multi-step flows end with a review step summarising every earlier choice; comparisons are side by side, not on separate pages |
| **Cognitive Load** | Mental effort needed to use an interface | Progressive disclosure: advanced or rarely-used options go behind a `Collapsible`/`Accordion`. Every field has a visible `FormLabel` (placeholders are not labels); non-obvious fields get `FormDescription` helper text |
| **Selective Attention** | People focus on a subset of stimuli | Put the message where the eyes already are: field errors via `FormMessage` beside the field, with RHF's `shouldFocusError` left on so the first invalid field gets focus. Toasts are for confirmations and grace periods, never for something the user must read to continue. No banner-style UI for critical information (banner blindness) |
| **Serial Position Effect** | First and last items are remembered best | The most important nav items go first and last in the sidebar. In menus, destructive items go **last**, after a `DropdownMenuSeparator`. Dialog footers keep shadcn's order: secondary on the left, primary on the right |
| **Von Restorff Effect** | The item that differs is remembered | **One** `default` (primary) button per view or region; other actions use `secondary`/`outline`/`ghost`. `destructive` is reserved for destructive actions. Emphasis (colour, badge) is reserved for states that need action. Colour is never the only signal — pair it with an icon or text (WCAG 1.4.1) |

**Flags:**
- A long flat form with no sections
- Placeholder text used instead of a label
- Validation errors shown only in a toast or a summary at the top, not at the field
- A required decision or important warning delivered only as a toast
- Two or more `default`-variant buttons competing in the same region
- `destructive` variant used for emphasis on a non-destructive action
- Status shown by colour alone
- A destructive menu item placed first or mixed in with routine items, without a separator
- A multi-step flow with no review step, or a detail tab that loses the record context

---

## 23. Grouping (Gestalt)

| Law | Definition | Convention |
|---|---|---|
| **Law of Proximity** | Things close together read as a group | Spacing encodes relationships: tight within a group (`gap-2`/`space-y-2`, label to input to helper), wider between groups (`gap-6`/`space-y-6`). A field's label, input, description and message sit together, never split by layout |
| **Law of Common Region** | Things inside a shared boundary read as a group | Use `Card` (or a bordered section) to group related content on dashboards and detail pages. Don't nest cards inside cards to show hierarchy; use headings and spacing inside the card |
| **Law of Similarity** | Similar-looking things read as a group | Same function looks the same everywhere (shared `cva` variants, `frontend-styling.md` §7). Different functions look different: links navigate (`<Link>`), buttons act (`<Button>`); never style one as the other without changing its role |
| **Law of Uniform Connectedness** | Visually connected things read as more related | Related controls are joined: `ToggleGroup` for mutually exclusive options, connected segments in a stepper, the bulk-actions toolbar attached to the table it acts on |
| **Law of Prägnanz** | People read complex shapes as the simplest form | One icon set project-wide (lucide, shadcn's default) with consistent size and stroke. Simple shapes and layouts; no ornamental borders, gradients or illustrations competing with content |

**Flags:**
- Uniform spacing everywhere, so groups can't be told apart
- A label visually closer to the neighbouring field than to its own input
- Cards nested inside cards
- A button styled as a link that navigates, or a link that performs an action
- Mixed icon sets, or icons of mismatched size/stroke in one view

---

## 24. Familiarity & Expectations

| Law | Definition | Convention |
|---|---|---|
| **Jakob's Law** | Users expect your product to work like the ones they already know | Follow platform and web conventions, and the house shell (`frontend-app-shell-and-quality.md` §11, §16): `Esc` closes overlays, `Enter` submits forms, browser Back undoes navigation (table state in URL params makes this work, `frontend-tables-dnd.md` §10), links look like links, the user menu lives in the sidebar footer. Prefer shadcn/Radix defaults over custom behaviour |
| **Mental Model** | What users think they know about how a system works | Name things in the user's domain language, not the database's: "Archived", not `is_deleted`; "Customer", not `account_entity`. Statuses, labels and grouping follow how the business talks about the work. The UI never exposes internal IDs, enum keys or stack traces |
| **Paradox of the Active User** | Users never read manuals; they start using the software immediately | No required tutorials or walkthroughs. Every empty state says what goes here and offers the first action ("No orders yet — Create order"). Icon-only buttons get a `Tooltip` and an `aria-label`. Help sits inline at the point of need (`FormDescription`), not in separate docs |
| **Postel's Law** | Be liberal in what you accept, conservative in what you send | Accept reasonable input variants and normalise them in the Zod schema (`.trim()`, `z.coerce`, `z.preprocess` to strip spaces/dashes from phone and account numbers, case-insensitive emails); send one canonical shape to the API. Liberal about **format**, never about **validity** — the server still validates strictly (security conventions apply) |

**Flags:**
- Custom keyboard, focus or overlay behaviour that overrides Radix defaults without a reason
- Navigation that breaks browser Back (state that should be in the URL kept in memory)
- Database column names, enum keys or internal IDs shown as UI labels
- An empty state that is blank or just says "No data"
- An icon-only button with no tooltip or accessible name
- A form that rejects a valid value because of spaces, dashes or letter case
- Loosening server-side validation in the name of Postel's Law

---

## 25. Speed, Targets & Progress

| Law | Definition | Convention |
|---|---|---|
| **Doherty Threshold** | Productivity soars when the system responds in under 400 ms | Already covered by mandatory skeletons (`frontend-app-shell-and-quality.md` §13) and optimistic UI on confirmed mutations (`frontend-app-shell-and-quality.md` §15). Also: paginated/filtered tables use `placeholderData: keepPreviousData` so the table doesn't blank between pages; search-as-you-type inputs debounce ~300 ms; detail views prefetch on row hover (`queryClient.prefetchQuery`); a submitting button shows its pending state right away (disabled, with a label change or inline icon — this is not the "bare spinner" flagged in `frontend-app-shell-and-quality.md` §13, which is about data views) |
| **Fitts's Law** | Time to hit a target depends on its distance and size | Interactive targets are at least **24 × 24 px** (WCAG 2.2 SC 2.5.8); icon buttons use shadcn `size="icon"`. The whole row is clickable to open details (`frontend-tables-dnd.md` §10), not just the ID cell. Checkbox and radio labels are clickable (`FormLabel` bound to the control). Actions sit next to what they act on (bulk toolbar by the table, submit at the end of the form); destructive actions sit away from frequent ones |
| **Flow** | Full, energised focus on the task | Don't interrupt: no modal for information that doesn't need a decision; inline editing where a full form is overkill; no forced reloads. Returning to a list restores its filters, page and scroll position (URL params). Frequent power actions get keyboard shortcuts, shown in the menu item or tooltip |
| **Parkinson's Law** | A task expands to fill the time available | Make tasks finish faster than users expect: correct `autoComplete` attributes on inputs, defaults and last-used values pre-filled, bulk actions for repeated work. Long flows state their length up front ("3 steps, about 2 minutes") |
| **Goal-Gradient Effect** | Motivation rises as the goal gets closer | Multi-step flows show a stepper with "Step x of n" and visibly completed steps. Long-running jobs (imports, exports, batch processing) show real progress, not an indefinite spinner |
| **Zeigarnik Effect** | Unfinished tasks are remembered better | Surface what is incomplete: draft badges, "unsaved changes" indicators, a React Router `useBlocker` prompt when leaving a dirty form, a resumable state for interrupted multi-step flows |

**Flags:**
- A paginated table that flashes empty or to a skeleton on every page change
- A search input that fires a request on every keystroke
- A submit button with no pending state, or one that can be double-submitted
- An interactive target under 24 × 24 px
- Only part of a clickable row actually clickable
- A modal used for non-blocking information
- Returning to a list resets its filters or page
- A dirty form you can leave with no warning
- A multi-step flow with no step indicator, or a long job with no progress

---

## 26. Perception & Emotion

| Law | Definition | Convention |
|---|---|---|
| **Aesthetic-Usability Effect** | Attractive design is perceived as more usable | Consistency is the aesthetic: design tokens (`frontend-styling.md` §7), the spacing scale, shared motion presets (`frontend-motion.md` §8), fixed-width pills (`frontend-tables-dnd.md` §10). In reviews and usability tests, don't let polish hide real usability problems — check the task, not just the look |
| **Peak-End Rule** | Experiences are judged by their peak and their end | Design the end of every flow: after a commit, a clear success toast and a sensible landing spot (the new record, or the list with that row highlighted). Error moments are the likely "peak": error boundaries (`frontend-app-shell-and-quality.md` §18) and `isError` states always give a plain-language message and a way forward (retry, go back), never a dead end |
| **Cognitive Bias** | Systematic errors of thinking that shape perception | No dark patterns that exploit biases: no pre-ticked consent, no confirmshaming copy ("No, I don't want to save money"), no fake urgency or scarcity, no hidden cancel/opt-out paths. In research and reviews, watch for your own bias (confirmation, false consensus) — test with real users and tasks |

**Flags:**
- A flow that ends on a blank page or an unchanged screen, with no confirmation
- An error state with no recovery action, or one showing raw technical errors
- Pre-checked consent or marketing opt-ins
- Guilt-tripping decline copy, or a cancel path harder to find than the accept path
- Fake countdowns or invented scarcity

---

## 27. Accessibility

Target: WCAG 2.2 AA. Contrast rules live with the tokens (`frontend-styling.md` §7);
target size is in §25 (Fitts's Law, 24 × 24 px).

| Concern | Convention |
|---|---|
| Focus | Every interactive element shows a visible focus indicator. `outline-none` only ever appears alongside a `focus-visible:ring-*` replacement (shadcn primitives already do this — keep it when wrapping them) |
| Keyboard | Everything reachable and operable by keyboard in a logical order. No positive `tabindex`. Clickable things are `<button>` or `<a>`, never a `<div onClick>` |
| Images | Meaningful images get `alt` text describing their content or purpose; decorative images get `alt=""`. Icon-only buttons get an `aria-label` (§24) |
| Zoom | The viewport meta never contains `user-scalable=no` or `maximum-scale=1` |
| Reflow & text spacing | At 400% zoom (320 CSS px wide) everything is still there and nothing needs horizontal scrolling, except tables, charts and maps inside their own scroll box (WCAG 1.4.10). Check it with a 320 px wide viewport: `document.documentElement.scrollWidth` is at most 320. Layouts also survive user text-spacing overrides (WCAG 1.4.12): no fixed heights on text containers. Truncated table cells (`truncate`) expose the full value in a `Tooltip` |
| Structure | Landmarks (`<nav>`, `<main>`) set once in `AppShell`. One `h1` per page, heading levels not skipped |
| Announcements | Async status changes are announced (`aria-live`); Sonner already does this for toasts. Form errors are tied to their field (shadcn `FormMessage` sets `aria-describedby`) |
| Tooling | `eslint-plugin-jsx-a11y` in lint; `@axe-core/playwright` scan on each E2E critical flow (`frontend-app-shell-and-quality.md` §17). Local/CI only |

**Flags:**
- `outline-none` / `focus:outline-none` with no `focus-visible` replacement
- `<div>` or `<span>` with `onClick` and no button/link semantics
- Positive `tabindex`
- Images with no `alt`, or decorative images with descriptive `alt`
- `user-scalable=no` or `maximum-scale=1` in the viewport meta
- Fixed `h-*` on containers holding wrapping text
- Truncated text with no way to see the full value
- A page with no `h1`, several `h1`s, or skipped heading levels

---

## 28. Performance

| Concern | Convention |
|---|---|
| Targets | Core Web Vitals at the 75th percentile: **LCP < 2.5 s**, **INP < 200 ms** (backs the Doherty Threshold, §25), **CLS < 0.1**. Check locally with Lighthouse / the browser performance panel |
| Images | WebP or AVIF. Every `<img>` has explicit `width` and `height` (or an `aspect-*` box) so it can't shift layout. `loading="lazy"` below the fold; `fetchpriority="high"` on the landing-page hero (`frontend-app-shell-and-quality.md` §16) |
| Code splitting | Each route is lazy-loaded with the router's `lazy` (`frontend-data-layer.md` §2), not `React.lazy` + `Suspense`: the router then loads the module and starts the data at the same time. Heavy, rarely-used dependencies (charts, editors) load with the feature that needs them |
| Fonts | At most 2 families and only the weights used; `font-display: swap`; preload the body font |
| Long lists | Non-paginated lists past a few hundred rows use TanStack Virtual. Server-paginated tables (`frontend-tables-dnd.md` §10) don't need it |
| Layout stability | Skeletons match the loaded layout (`frontend-app-shell-and-quality.md` §13); fixed-width pills (`frontend-tables-dnd.md` §10); nothing is inserted above content the user is reading. Within a component:<br>• **Changing numbers** use `tabular-nums` (`frontend-styling.md` §7).<br>• **A button whose label changes** (Save → Saving…, Copy → Copied) keeps the width of its longest label: stack every label in one `inline-grid` cell with the inactive ones `invisible`. A spinner is laid over the hidden label rather than replacing it.<br>• **A border that marks hover, focus or selection** exists in every state, transparent when inactive, or is a `ring`/`outline` instead.<br>• **A late result** (a preview, a validation hint) gets its final-size space at the moment of the click.<br>• **Toasts never enter the page flow** (`frontend-app-shell-and-quality.md` §14) |

**Flags:**
- `<img>` with no dimensions or aspect box
- PNG/JPEG photos where WebP/AVIF would do, or above-the-fold images lazy-loaded
- A route bundled eagerly into the main chunk
- Extra font families or unused weights loaded
- A long non-paginated list rendered in full
- Content that jumps when async data, images or banners arrive
- A button that resizes when its label or a spinner swaps in; a border that appears only on hover, focus or selection

---

## 29. Search, Content & Onboarding

| Area | Convention |
|---|---|
| **Search** | The query lives in the URL (like table state, `frontend-tables-dnd.md` §10), debounced ~300 ms (§25). The no-results state echoes the query and offers "Clear filters" or suggestions. Matching text is highlighted in results |
| **Labels & buttons** | Sentence case everywhere, except a Flutter app's English button, menu, segmented-control and column labels on iOS, which use Apple's title style (`mobile-flutter.md` §11). Buttons say what they do — "Create order", "Delete 3 orders" — never "Submit", "OK" or "Yes" |
| **Error messages** | Say what happened and how to fix it, in plain language, without blaming the user ("That email is already registered — sign in instead?"). Never raw codes or stack traces (§24) |
| **Formatting** | Dates, times, numbers and currency go through `Intl` (`Intl.DateTimeFormat`, `Intl.NumberFormat`) in the user's locale — no hand-built format strings. Counts pluralize through `Intl.PluralRules` or the i18n library's plural forms, never `count + ' items'`, which shows "1 items". Relative times use `Intl.RelativeTimeFormat` and switch to an absolute date after 7 days ("12 Mar", not "340 days ago"). "Just now" replaces "0 seconds ago" |
| **Text from data** | Names, emails, URLs and titles can be any length. Unbreakable strings (emails, URLs, IDs) get `break-words` or `[overflow-wrap:anywhere]`. A truncating child of a flex row needs `min-w-0`. Initials come from whole characters (`Array.from`, or `Intl.Segmenter` for emoji sequences), never `.charAt(0)`. Check components against `templates/worst-case-data.md` (`frontend-app-shell-and-quality.md` §17) |
| **Terminology** | One term per concept across the app, in the user's domain language (Mental Model, §24) |
| **Onboarding** | No forced tours; any tutorial can be skipped and reopened. First-run experience is the empty states themselves, each offering the first action (Paradox of the Active User, §24) |

**Flags:**
- Search state that isn't in the URL, or a bare "No results"
- Generic button labels ("Submit", "OK", "Yes") on actions that have a specific verb
- Title Case or ALL CAPS labels (outside the iOS exception in `mobile-flutter.md` §11)
- Error messages that only state a code, or blame the user
- Hand-formatted dates or numbers; string-concatenated plurals; relative times with no switch to an absolute date
- An email, URL or ID that overflows its row; initials taken with `.charAt(0)`
- Two terms used for the same concept
- A tutorial or tour that can't be skipped

---

## Coverage Map

Existing conventions that already satisfy a law. When reviewing, cite the
existing section rather than raising a duplicate flag.

| Existing convention | Laws satisfied |
|---|---|
| Single app shell, fixed landing layout, one Sonner position, shadcn primitives (`frontend-app-shell-and-quality.md` §11, §14, §16, `frontend-styling.md` §7) | Jakob's Law, Law of Similarity |
| Mandatory layout-matching skeletons (`frontend-app-shell-and-quality.md` §13) | Doherty Threshold, Aesthetic-Usability Effect |
| Optimistic UI + Sonner grace period with Cancel (`frontend-app-shell-and-quality.md` §15) | Doherty Threshold, Peak-End Rule, Flow |
| No `AlertDialog` before a plain Save (`frontend-app-shell-and-quality.md` §15) | Tesler's Law, Flow |
| Table state in URL params (`frontend-tables-dnd.md` §10) | Jakob's Law (Back works), Flow |
| Inline row actions + context menu from one config (`frontend-tables-dnd.md` §10) | Fitts's Law, Pareto Principle |
| Row click opens a modal or a tabbed detail page by payload size (`frontend-tables-dnd.md` §10) | Chunking, Cognitive Load, Fitts's Law |
| Filter row under the header, one control per column (`frontend-tables-dnd.md` §10) | Law of Proximity |
| Bulk actions toolbar enabled only when rows are selected (`frontend-tables-dnd.md` §10) | Law of Uniform Connectedness, Hick's Law |
| Fixed-width pills (`frontend-tables-dnd.md` §10) | Aesthetic-Usability Effect, Law of Similarity |
| One action menu per repeated card (`frontend-styling.md` §7) | Hick's Law, Cognitive Load |
| Status dot plus one word on neutral cards (`frontend-styling.md` §7) | Von Restorff Effect, Law of Prägnanz |
| Persisted density/column order with Reset (`frontend-tables-dnd.md` §10, `frontend-app-shell-and-quality.md` §12) | Flow |
| Route + feature error boundaries with retry (`frontend-app-shell-and-quality.md` §18) | Peak-End Rule |
| Save/Update disabled unless `formState.isDirty` (`frontend-data-layer.md` §4) | Mental Model (Save only means something when there's a change), Zeigarnik Effect (an enabled Save signals unsaved work) |
| `useReducedMotion` fallbacks (`frontend-motion.md` §8) | Cognitive Load |
