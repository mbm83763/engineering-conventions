# Apple HIG: iOS and macOS design

How to use Apple's Human Interface Guidelines, kept in `references/hig/` as one page per
HIG topic in Apple's own wording. Each page opens with its source link and a one-line summary,
and most give the date Apple last changed them. Headings for platforms are relabeled
`Mobile (iOS, iPadOS)` and `Desktop (macOS)`. Guidance only for tvOS, visionOS and watchOS is
omitted.

The pages are Apple's text, not this skill's. The routing tables below are adapted from
dickwu/apple-design-skill under the MIT License.

## When to use the pages

| Work | Use |
|---|---|
| A Flutter screen that ships to iOS (or macOS) | The pages below, plus `mobile-flutter.md` §11 for the Flutter names |
| An iOS or macOS design review, or a question about Apple's guidelines | The pages below |
| A React web app | Apple's principles only, never its platform values or iOS patterns: no pt sizes, no 44 pt targets, no "avoid an app-specific appearance setting". The frontend files' numbers and patterns stay the rule, e.g. 16px body text (`frontend-ui-interaction.md` §7) and the light/dark toggle (`frontend-app-shell-and-quality.md` §12) |
| An Android app, or the Android side of a Flutter app | Not the HIG: Material conventions (`mobile-android.md`, `mobile-flutter.md` §11) |
| Native SwiftUI, UIKit or AppKit | Not a house stack: follow that repo's own conventions. The pages still apply to its design |

## Rules

1. **Read the page before you cite it.** Don't review from memory. Each page's header gives
   the date Apple last changed it, and Apple revises the guidelines several times a year.
2. **Load 8 to 12 pages per review**, never the whole folder: the always-load set, then 3 to 6
   pages for what is on screen. When a page name is ambiguous, check the summary at the top of
   the page.
3. **Cite as `page.md › Heading`**, e.g. `sheets.md › Best practices`. `scripts/check-refs.mjs`
   checks that the page and heading exist. Quote under 15 words and paraphrase the rest. Never
   paste passages into an answer.
4. **No page covers it → say it's judgment.** Never invent a guideline.
5. **Findings follow `SKILL.md` → Review output.** The Why is the page citation. The Fix is
   written in the user's framework (`BottomNavigationBar` or `CupertinoTabBar`, not
   `UITabBarController`, for Flutter).
6. **On a house stack, the house rule wins any conflict; the HIG only fills the gaps.** Where
   the house deliberately follows Apple, the house file says so, e.g. title-style button labels
   on iOS (`mobile-flutter.md` §11). Examples where the house rule stands: 48 dp targets on
   Android beside Apple's 44 pt on iOS (`mobile-flutter.md` §11), and the contrast rules in
   `frontend-ui-interaction.md` §7. A difference between a house rule and the HIG is not a
   review finding.

## Always load

`accessibility.md`, `layout.md`, `typography.md`, `color.md`, plus `designing-for-ios.md` or
`designing-for-macos.md` (or both) for the platform in front of you.

## Load by what is on screen

| The design shows | Load |
|---|---|
| Tabs, sidebar, split view, back navigation | `tab-bars.md`, `sidebars.md`, `split-views.md`, `toolbars.md`, `gestures.md` |
| Buttons, menus, actions | `buttons.md`, `menus.md`, `context-menus.md`, `pop-up-buttons.md`, `pull-down-buttons.md` |
| Sheets, dialogs, popovers, alerts | `modality.md`, `sheets.md`, `alerts.md`, `action-sheets.md`, `popovers.md` |
| Forms, text entry, pickers | `entering-data.md`, `text-fields.md`, `pickers.md`, `toggles.md`, `virtual-keyboards.md` |
| Lists, tables, collections, cards | `lists-and-tables.md`, `collections.md`, `labels.md`, `scroll-views.md` |
| Search | `searching.md`, `search-fields.md` |
| Glass, blur, translucent bars | `materials.md` |
| Dark appearance | `dark-mode.md` |
| Icons, symbols, app icon | `icons.md`, `sf-symbols.md`, `app-icons.md` |
| Motion, transitions, haptics | `motion.md`, `playing-haptics.md` |
| Loading, progress, errors, empty states | `loading.md`, `feedback.md`, `progress-indicators.md`, `writing.md` |
| First run, sign-in, permissions | `onboarding.md`, `launching.md`, `managing-accounts.md`, `privacy.md`, `sign-in-with-apple.md` |
| Settings | `settings.md` |
| Windows, menu bar, keyboard, pointer (macOS) | `windows.md`, `the-menu-bar.md`, `keyboards.md`, `pointing-devices.md`, `focus-and-selection.md` |
| Two displays, a fold, bars on the side (iPhone Duo) | `designing-for-iphone-duo.md`, `split-views.md`, `toolbars.md`, `tab-bars.md` |
| Notifications, widgets, Live Activities | `notifications.md`, `managing-notifications.md`, `widgets.md`, `live-activities.md` |
| Charts | `charting-data.md`, `charts.md` |
| Checkout, Apple Pay | `apple-pay.md`, `buttons.md` |
| AI features | `generative-ai.md`, `machine-learning.md` |
| Brand expression | `branding.md`, `design-principles.md` |

The Flutter code patterns for glass and blur live in the `mobile-flutter.md` Flags.

## Page dates

The pages are a copy from 2026-10-28, and the skill has no script to refresh them. When a
finding depends on something Apple may have changed since, open the page's source link and check.
