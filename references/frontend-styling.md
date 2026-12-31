# Frontend: Styling & Design Tokens

Vite + React + TypeScript. Covers Tailwind v4 + shadcn/design tokens, typography & contrast,
visual direction and repeated cards. Animation is in `frontend-motion.md`; tables and
drag-and-drop in `frontend-tables-dnd.md`. For UX laws, accessibility and performance see `frontend-ux.md`. For folder structure/data-layer see
`frontend-data-layer.md`; for app shell/settings/testing/naming see
`frontend-app-shell-and-quality.md`.

## Table of contents
- [7. Styling, shadcn & Design Tokens](#7-styling-shadcn--design-tokens)
  - [Typography & Contrast](#typography--contrast)
  - [Visual Direction](#visual-direction)
  - [Repeated Cards](#repeated-cards)

---

## 7. Styling, shadcn & Design Tokens

| Concern           | Convention                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cn()`            | Always used to merge classNames — no string concatenation                                                                                                                                                                                                                                                                                                 |
| Variants          | `cva()` co-located with the component, no `if`-chains choosing classNames                                                                                                                                                                                                                                                                                 |
| shadcn primitives | Never hand-edited — extend via wrapper `cva`, or regenerate via CLI                                                                                                                                                                                                                                                                                       |
| Inline styles     | Banned except for genuinely dynamic values Tailwind can't express (computed width, drag transforms)                                                                                                                                                                                                                                                       |
| Tailwind version  | **v4, CSS-first.** Installed with the `@tailwindcss/vite` plugin; configuration lives in `globals.css` (`@import "tailwindcss"`, `@theme`, `@custom-variant`, `@plugin`). There is no `tailwind.config.ts`                                                                                                                                                |
| Design tokens     | Semantic CSS variables on `:root` (`--brand`, `--success`, `--warning`) in **OKLCH**, with a `.dark` override for every token, exposed to Tailwind through `@theme inline` (`--color-brand: var(--brand)` → `bg-brand`, `text-brand`, `bg-brand/50`). This is the shadcn/ui v4 layout. Components never hardcode colors or branch on `dark:` per instance |
| Dark mode         | `@custom-variant dark (&:is(.dark *));` so the `.dark` class on `<html>` (`frontend-app-shell-and-quality.md` §12) drives it                                                                                                                                                                                                                                                                  |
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
- **Radius & density** — the `--radius` value and default table density (`frontend-app-shell-and-quality.md` §12)

Default when nothing is specified: **clean enterprise** — neutral surfaces, one
brand accent, shadcn default radius, flat surfaces with borders rather than
heavy shadows. Deviation is a product decision, noted in that comment block.

**Anti-patterns:** neon or oversaturated accents, heavy decorative gradients,
glassmorphism/blur on data-dense screens, more than one accent color competing
for primary emphasis, mixing visual styles (flat with skeuomorphic) in one product.

### Repeated Cards

For a grid or list of similar records, such as projects, deployments or
customers. Tabular data stays in `DataTable` (`frontend-tables-dnd.md` §10), which keeps its inline row
actions and context menu.

| Concern      | Convention                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Surface      | Neutral `Card` in every state. Status color never fills or tints the card, its border or its header                                                                                                                |
| Status       | A dot plus one word ("Ready", "Failed"), colored from a semantic token. The dot is `aria-hidden`; the word carries the meaning (`frontend-ux.md` §22). Fixed-width pills (`frontend-tables-dnd.md` §10) are for table columns                                |
| Main content | The latest meaningful change: what changed, where and when, readable without opening the card. A deployment shows its commit message, branch and time. A chart appears only if it drives a decision on that screen |
| Actions      | Every action sits in one `DropdownMenu`, opened from an icon button with a `Tooltip` and `aria-label` (`frontend-ux.md` §24). No other buttons or action icons on the card. Destructive items go last (`frontend-ux.md` §22)                         |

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
