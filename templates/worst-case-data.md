# Worst-case data

Realistic values that break UI, grouped by the kind of value a component renders. Each is
something a real user could produce. A project copies the rows its features need into a test
fixture:

- web: `src/test/fixtures/worst-case.ts` (`frontend-app-shell-and-quality.md` §17)
- Flutter: `test/fixtures/worst_case.dart` (`mobile-flutter.md` §10)

Never paste the whole catalog unused.

Emails and URLs use `example.com`, `example.org` or `.test`, so a fixture never points at a
real inbox or site.

## People and names

| Value                                  | Breaks                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `Aleksandra Wiśniewska-Kowalczyk`      | Long, hyphenated, diacritics; wraps to two lines, and the hyphen is a break point       |
| `Christopher Alexander Montgomery III` | Long with a suffix; naive first + last initials give `CI`                               |
| `Jo` / `J`                             | Very short; an empty-looking name column, a tiny click target when the name is the link |
| `Ólafur Darri Ólafsson`                | Leading accented capital; uppercase and sort logic                                      |
| `Đặng Thị Ngọc Hân`                    | Stacked diacritics; clipped by a tight line height with `overflow: hidden`              |
| `王秀英`                               | CJK, no spaces; "first + last word" initials find one word                              |
| `نور الهدى عبد الرحمن`                 | Right-to-left; punctuation and icons land on the wrong side without `dir="auto"`        |
| `Seán O'Brien-Ó Súilleabháin`          | Apostrophe and accents; escaping, initials, search                                      |
| `María José de la Cruz y Fernández`    | Lowercase particles; initials and "last name" sorting                                   |
| `dana`                                 | All lowercase; initials should still be uppercase                                       |
| `🦊 Fox`                               | Emoji first; `.charAt(0)` returns half a surrogate pair                                 |
| `👩🏽‍💻 Priya`                             | A joined emoji sequence; `.length` is 7+, slicing breaks it apart                       |
| ` Sam   Lee`                           | Leading, trailing and repeated spaces; initials from empty words                        |
| _(missing)_                            | No name, only an email; the UI needs a fallback                                         |

## Emails, URLs, identifiers

| Value                                                                                                 | Breaks                                                                                  |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `bartholomew.fitzgerald@northwind-industries-holdings.example.com`                                    | Unbreakable; pushes siblings off the row without `overflow-wrap: anywhere`              |
| `a@b.test`                                                                                            | Shortest realistic; a layout built for long emails looks empty                          |
| `first.last+billing-notifications@example.com`                                                        | Plus-addressing; validation that rejects `+`, truncation that hides the meaningful part |
| `https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c?tab=comments&filter=unresolved` | Long URL; end truncation hides the part that differs                                    |
| `9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f`                                                                | UUID; a candidate for middle truncation                                                 |
| `Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf`                                         | File name; end truncation hides the version and extension                               |

## Labels and copy from data

| Value                                                     | Breaks                                            |
| --------------------------------------------------------- | ------------------------------------------------- |
| `Senior Product Design Engineer, Platform Infrastructure` | Long title; three lines in a secondary slot       |
| `Invitation expired 12 days ago`                          | Long status badge; squeezes the name column       |
| `Benachrichtigungseinstellungen`                          | German compound, no spaces; label overflow        |
| `Paramètres de confidentialité et de sécurité`            | Translation runs about 30% longer than English    |
| Twelve tags on one item                                   | A wall of tags; needs a `+8` overflow             |
| `Untitled` / empty string / `   `                         | Missing title; collapsed heading, zero-height row |
| `<script>alert(1)</script>` / `&amp;` / `**bold**`        | Must render as literal text                       |
| `Line one` + newline + `Line two`                         | A newline in a single-line field                  |
| A 2,000-character pasted description                      | Clamping, "show more", textarea growth            |

## Numbers and money

| Value                                    | Breaks                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| `0`                                      | Zero states, empty progress, division by zero in percentages                      |
| `1`                                      | Plurals: "1 members", "1 days ago"                                                |
| `1284` / `1000000`                       | Thousands separators; badge width, or compact `1M` where precision doesn't matter |
| `12345678.9` as currency                 | Overflows totals columns                                                          |
| `-42.5`                                  | Negative sign, colour logic, accounting parentheses                               |
| `0.1 + 0.2`                              | `0.30000000000000004` rendered raw                                                |
| `142%` / `-3%`                           | Progress bars and meters past their bounds                                        |
| `null` / `undefined` / `NaN`             | Rendered literally                                                                |
| `1.284` in `de-DE` vs `1,284` in `en-US` | Hard-coded separators                                                             |
| A live value going `99` → `100`          | Width jump without `tabular-nums`                                                 |

## Collections

| Value                                    | Breaks                                                |
| ---------------------------------------- | ----------------------------------------------------- |
| 0 items                                  | Whether an empty state exists at all                  |
| 1 item                                   | Grids that look broken with one card; "1 of 1"        |
| Exactly the page size, and page size + 1 | Off-by-one counts; an empty page 2                    |
| 1,000+ items unpaginated                 | Scroll performance; "Showing 40 of 1,284" copy        |
| One item ten times larger than the rest  | Grid rows stretching to the tallest item              |
| Items with identical names               | Lists where the name is the only distinguishing field |

## Time

| Value                           | Breaks                                               |
| ------------------------------- | ---------------------------------------------------- |
| Now                             | "0 seconds ago" instead of "just now"                |
| 12 days, 11 months, 3 years ago | Relative-time thresholds; absolute date after 7 days |
| A future date                   | "in 3 days" vs "-3 days ago"                         |
| `1970-01-01`                    | A zero timestamp shown as a real date                |
| `2025-12-31T23:30:00-08:00`     | A different day in UTC and in the user's time zone   |
| `1,284 hours`                   | Durations that never roll up to days                 |

## Images and media

| Value                                | Breaks                                                              |
| ------------------------------------ | ------------------------------------------------------------------- |
| An avatar URL that 404s              | A broken-image icon instead of the initials fallback                |
| No avatar                            | The fallback itself: initials, colour, same size as a real avatar   |
| A 4000×200 or 200×4000 image         | Distortion without `object-fit: cover`; a card blown out vertically |
| A transparent dark logo in dark mode | Invisible                                                           |
| A slow image                         | Layout shift without fixed dimensions or an aspect box              |

## States

| Value                        | Breaks                                                    |
| ---------------------------- | --------------------------------------------------------- |
| Loading                      | Skeletons that don't match the final layout               |
| An API error                 | No error state, or a raw `TypeError` shown                |
| Partial data                 | Optional fields filled on some rows only; misaligned rows |
| Every status at once         | All enum values in one list; badge widths vary            |
| No permission                | Disabled actions; does the row keep its layout?           |
| The current user in the list | "You" labels; actions that shouldn't apply to yourself    |

## Environment

| Condition                                                         | Breaks                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------- |
| The narrowest supported width (tablet; a small phone for Flutter) | Every overflow above at once                            |
| A narrow sidebar placement                                        | Components built full width, reused in a 280px column   |
| A very wide window (2560px)                                       | Lines too long to read                                  |
| 200% zoom or the largest text scale                               | Fixed heights that clip growing text                    |
| Dark mode                                                         | Hard-coded colours, invisible borders and logos         |
| Right-to-left                                                     | Icons, chevrons, padding, the order of trailing actions |
| Touch (tablet)                                                    | Hover-only actions can't be reached                     |
