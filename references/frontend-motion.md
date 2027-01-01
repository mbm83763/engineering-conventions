# Frontend: Motion

Load when the change adds or reviews an animation or transition. Styling: `frontend-styling.md` §7.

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
| Interruptions       | An animation always starts from where the element is now, never from where the previous one would have ended. State changes on the click, and the animation only shows it: clicks are never disabled, ignored or queued while something animates. For UI that can be re-triggered quickly (toggles, toasts), use CSS transitions or Motion values, which retarget mid-flight. CSS keyframes restart from zero, which only shadcn overlays may do (below). Gestures use springs, which keep their velocity                                                       |
| Animated properties | Only `transform` and `opacity`. Size or position changes use Motion's `layout` prop — never animate `width`, `height`, `top`, `left` or `margin`. List the properties that transition; never `transition: all` or Tailwind's `transition-all`                                                                                                                                                                                                                                                                               |
| Frame budget        | No `setState` per frame in `pointermove`, `scroll`, drag or `requestAnimationFrame` handlers: write to `ref.current.style.transform` or a Motion value. Set `transform` on the element that moves, never through a CSS variable on its parent, which recalculates every descendant each frame. `will-change: transform` goes only on an element where a one-pixel shift or dropped frames have been seen, never on `*` or large containers. Animated `blur()` stays under 20px; 2–5px is enough to soften a crossfade       |
| Data surfaces       | Tables, charts, numbers and dashboards don't animate on mount or refetch. They animate only to show a real change in value after a user action                                                                                                                                                                                                                                                                                                                                                                              |
| Stagger             | 30–80 ms between items and ≤ 300 ms in total, for a group's entrance only. Stagger never blocks interaction                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Hover               | Hover motion only for fine pointers, because touch fires a hover on tap that then sticks (tablets are in scope, `frontend-app-shell-and-quality.md` §20). Tailwind v4's `hover:` variant already applies only under `(hover: hover)`; hand-written `:hover` CSS goes inside `@media (hover: hover) and (pointer: fine)`                                                                                                                                                                                                                                         |
| Tooltips            | One `TooltipProvider` at the app root, so once one tooltip has opened, its neighbours open without the delay (Radix `skipDelayDuration`)                                                                                                                                                                                                                                                                                                                                                                                    |
| Reduced motion      | `useReducedMotion()` respected, presets have a safe fallback. Reduced means fewer and gentler, not none: keep opacity and colour changes that aid understanding, and drop movement, scaling and parallax                                                                                                                                                                                                                                                                                                                    |
| shadcn overlays     | Menus, selects, popovers, tooltips and dialogs keep shadcn's own CSS animation (`tw-animate-css`) and take easing and durations from the `overlay` presets in `lib/motion.ts`. Radix removes a closing overlay as soon as no CSS keyframe animation is running, so an exit written as a CSS transition, or as `AnimatePresence` around shadcn's wrapper, never shows. Motion there means rebuilding the overlay on raw Radix with `forceMount`; do that only when the design needs it                                       |
| `AnimatePresence`   | Wraps only the minimal exiting subtree, never entire page trees                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

```css
/* globals.css */
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
}   /* Tailwind's ease-out and ease-in-out classes now use these curves */

@media (prefers-reduced-motion: reduce) {
  [data-state] {   /* shadcn overlays: keep the fade, drop the zoom and slide */
    --tw-enter-scale: 1 !important;
    --tw-exit-scale: 1 !important;
    --tw-enter-translate-x: 0 !important;
    --tw-enter-translate-y: 0 !important;
  }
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

// For shadcn overlays, which animate with CSS: <DropdownMenuContent className={overlay.menu}>
export const overlay = {
  menu: "ease-out duration-200 data-[state=closed]:duration-150",   // also selects, popovers, tooltips
  dialog: "ease-out duration-250 data-[state=closed]:duration-180",
} as const;
```

**Flags:**

- Inline `animate={{}}` duplicating an existing preset
- Magic transition numbers, or one duration used for every kind of motion
- `ease-in` / `easeIn` on any UI transition, or the built-in `ease-out` where `--ease-out` belongs
- Motion on a keyboard-triggered action, or on a surface seen 100+ times a day
- `scale(0)` as a start state; a popover or dropdown scaling from its centre instead of its trigger
- A button or menu disabled, or a click ignored, until an animation finishes; an animation other than a shadcn overlay's that jumps or restarts when triggered again mid-flight
- Animating `width`/`height`/`top`/`left`/`margin` instead of `transform` or the `layout` prop
- `transition: all` or `transition-all`
- `setState` inside a per-frame handler; a moving element's `transform` driven by a CSS variable set on its parent; blanket `will-change`
- Tables, charts or numbers that re-animate on every mount or refetch
- Ungated hand-written `:hover` motion
- Exit slower than enter, or any UI transition over 400 ms
- Decorative or looping motion that doesn't explain a change
- `AnimatePresence` over-wrapping, or around a shadcn overlay (its exit never shows)
- Easing or duration classes written on a shadcn overlay instead of an `overlay` preset; `ease-out` used without the curves in `globals.css`
- No reduced-motion fallback on large/vestibular-heavy animations
