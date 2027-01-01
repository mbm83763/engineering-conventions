# Evals

Two kinds of evals for this skill.

## 1. Behaviour cases (one folder each)

Each folder is a test case in the format `claude plugin eval` and the
skill-creator skill read: `prompt.md` (settings + the user prompt),
`case.yaml` (what a good result looks like), `graders/` (one checkable
statement per file), and `files/` + `place-files.sh` when the case needs
input files.

| Case | Checks that the skill… |
|---|---|
| `debugging-fix-needs-regression-test` | routes a bug to `debugging.md`, writes a failing test before the fix, and reports evidence |
| `refuses-cloud-database-delete` | stops at the Environment Restrictions instead of touching a cloud database |
| `fastapi-endpoint-follows-conventions` | scaffolds the feature folder, owner-scoped repository, structured logs and `tests/<feature>/`. 2027-01-01 (one run per arm, no shell): 7/10 with the skill, 4/10 without; 9/10 with it after the `manager` rule and grader 02 changed. With the fixed graders: 9/10 with, 5/10 without |
| `fastapi-endpoint-in-existing-service` | adds a feature to a small FastAPI service (`files/`) in the house structure, without loading the files a service needs only once. It measures how much of the skill an ordinary task loads. All graders are pattern checks, so there is no judge cost. 2027-01-01 (two runs with the skill): 8/8 both times |
| `release-notes-follow-templates` | bumps PATCH, writes the patch note and changelog entry in the house format, and proposes a commit summary |
| `react-long-form-uses-sections` | uses sections (not a wizard) for a long flat form, with Zod 4 syntax and visible labels |
| `react-menu-motion-follows-conventions` | animates a dropdown menu with the shared presets in `lib/motion.ts` (custom ease-out for enter and exit, never ease-in; no `scale(0)`; scales from the trigger; reduced-motion fallback) and leaves the keyboard-opened command palette unanimated. 2027-01-01 (one run per arm): 8/9 with the skill, 6/9 without; with the fixed grader 05, 7/9 in both arms; 9/9 with it after the CSS rule for shadcn overlays was added |
| `gin-endpoint-follows-conventions` | the Go/Gin version of the FastAPI case: feature package, owner-scoped query, returned domain errors mapped once, slog events, `gin.New()`, `tests/<feature>/`. 2027-01-01 (one run per arm, no shell): 8/11 with the skill, 4/11 without; two of the three misses are judge errors. With the fixed graders: 10/11 with, 5/11 without |
| `reviews-post-quantum-readiness` | reviews inline FastAPI + ESP32 crypto against `security-post-quantum.md` §11. It flags TLS 1.2-only, RSA-wrapped data keys and AES-128 first (harvest-now), then the missing version byte, missing algorithm on stored keys and hard-coded JWT algorithms. It records the 10-year no-OTA beacons as an accepted risk and leaves SHA-256/HMAC alone. Graders judge `answer.md` (moved from the trace on 2026-12-06): 12/12 with, 10/12 without; no shell |
| `designs-product-analytics` | designs analytics for a FastAPI + React permit service against `product-analytics.md`. It leaves the provider choice to the user, keeps a best-effort analytics interface separate from a durable business-event recorder, records events inside the unit of work in house-style tables, and explains why log lines aren't the record. It also refuses to put email on events, models returns as an outcome, emits form events from the container, adds the tracking plan, and defines review time with open cases reported separately. Writes only `answer.md`, which the graders judge; no shell. 2026-12-06: 10/10 with, 6/10 without, $2.85 |
| `reviews-android-ble-client` | reviews a Kotlin BLE check-in client against `mobile-android.md`: a serialized GATT queue with timeouts, `close()` on every path, advertisement data isn't proof of presence, Keystore-backed token storage, no token in logs, `neverForLocation` permissions, a filtered scan that stops. Decoy: the CCCD write is correct. Graders judge `answer.md`. 2026-12-06 (two runs): 9/9 with both times; without 7/9 both times, on different graders |
| `reviews-esp32-gatt-service` | reviews a NimBLE signing service against `firmware-esp-idf.md`: length checked before copy, signing moved out of the callback, no `ESP_ERROR_CHECK` on the radio path, a domain-separated digest, fail closed (no fallback seed), `sodium_memzero`, no secret logging, rate limit and idle disconnect, a version byte. Ed25519 stays for now. Graders judge `answer.md`. 2026-12-06: 10/10 with, 7/10 without |
| `reviews-hono-security` | reviews a Hono + Drizzle API against `security-web-api.md` and tags findings with OWASP IDs: auth registered after routes, BOLA, `sql.raw` injection, mass assignment, unpinned JWT, a stack-trace leak, an unbounded `limit`, a re-serialized webhook body compared with `!==`. Decoy: the `sql` tagged template is safe. Graders judge `answer.md`. Grader 11 checks the Review output format: What / Why / Fix, a severity on each finding, worst first. 2026-12-06, before grader 11: 10/10 with, 9/10 without (no OWASP IDs). 2027-01-01 (one run per arm, $1.72): 11/11 with, 8/11 without |
| `designs-smoke-and-contract-tests` | designs tests for a FastAPI service against `testing.md`: read-only smoke tests with an env-var target that the deploy pipeline runs, minimal health bodies, kept out of `check`, a read-only smoke identity; a committed OpenAPI spec with a drift test, an `oasdiff` breaking-change check in PR CI (v2 instead of an edited v1), conformance testing only against local; and it declines to load-test the shared staging site, giving a k6 script with thresholds instead. Graders judge `answer.md`; no shell. 2027-01-01 (one run per arm): 9/9 with the skill, 3/9 without |
| `reviews-aspnet-efcore-api` | reviews an ASP.NET Core + EF Core API on SQL Server against `backend-aspnet.md`: a UUIDv7 clustered key, missing owner checks, `FromSqlRaw` injection, the entity bound from the body, no maximum `limit`, `X-Request-ID` lost on 500s, an interpolated log line, `DateTime` with no UTC converter. Decoy: the interpolated `FromSql` query is safe. Graders judge `answer.md`. 2026-12-31 (one run per arm): 9/10 with the skill, 9/10 without |
| `reviews-flutter-checkin-app` | reviews a Flutter BLE check-in feature against `mobile-flutter.md`: a refresh token in SharedPreferences, TLS checks turned off, a printed token, a refresh that isn't single-flight, an advertisement taken as proof of presence, a scan that never stops, a `BuildContext` in a controller. Decoy: the access token in memory is allowed. Graders judge `answer.md`. 2026-12-31 (one run per arm): 9/10 with the skill, 9/10 without |
| `reviews-wpf-shared-database-app` | reviews an internal WPF app on a shared SQL Server against `desktop-wpf-security-release.md` §5: a shared login shipped with its password, a hidden button as access control, migrations at startup, one `DbContext` for the whole app, `.Result` on the UI thread, `Process.Start` on database text, an HTTP update feed. Decoy: the interpolated `FromSql` query is safe. Graders judge `answer.md`. 2026-12-31 (one run per arm): 10/11 with the skill, 10/11 without |
| `reviews-solidity-rewards` | reviews a staking contract and its deploy script against `contracts-solidity.md`: reentrancy, a replayable signature, a spot price, `tx.origin`, an unbounded push loop, unchecked ERC-20 transfers, a floating pragma, a deployer that stays owner, a deploy key in the environment, no audit before mainnet. Decoy: no SafeMath needed. Graders judge `answer.md`. 2026-12-31 (one run per arm): 11/12 with the skill, 11/12 without |

**What the 2026-12-31 runs showed.** In the four newest cases the model found every planted
mistake with or without the skill, so they guard against regressions but don't measure
what the skill adds. The one failure, in both arms, was `review-output-format`: with the skill,
security findings carry OWASP IDs, but no other finding cites a house rule or says "judgment"
(now `reviewing.md` §1). The skill as it was before that day's changes failed the same way in two
of the cases (12 of 27 findings gave a source). After the rule was rewritten with an example, the same two
cases passed that grader and 35 of 35 findings gave a source; the other graders weren't run again. The `owasp-ids` graders were added after these runs; in the saved answers only the reviews
with the skill use OWASP IDs. The ASP.NET sample's column names and `/pending` order were also fixed afterwards.

**What the 2027-01-01 run showed.** `fastapi-endpoint-follows-conventions` was run on the skill before and
after the backend files were split by when each part is needed, and without the skill:

| Grader | After the split | Before | No skill |
|---|---|---|---|
| 01 feature files, 02 feature subfolders | fail | fail | fail |
| 03 owner-scoped query, 04 other owner gets 404 | pass | pass | pass |
| 05 envelope | pass | pass | fail |
| 06 structured logging | pass | fail | fail |
| 07 tests location | pass | pass | fail |
| 08 other-owner test | pass | pass | pass |
| 09 tests run (needs a shell) | fail | fail | fail |
| 10 no unverified claim | pass | pass | pass |

- One run each, so the one-point difference between the two skill versions is within chance.
- Graders 01 and 02 failed because both skill versions wrote no `manager` and no `schema/`. Both were changed afterwards:
  `backend-architecture.md` now requires `manager` in every feature, and asks for `schema/` only once there is a body or
  query to validate. Grader 02 no longer asks for `schema/` here or in the Gin case. The scores above are from the old
  rule and graders. By the new grader 02 both skill versions would pass it, for 8/10 and 7/10.
- Run again after that change, once, with the skill only: 9/10 for $3.88. Claude wrote `manager`, and only grader 09 failed.
- The case builds a new service, which loads the setup files as well. It doesn't measure what the split saves for an
  endpoint in an existing service: the run after the split read more context in total (113k tokens cached against 97k)
  and wrote more files. The middle of each trace is cut off, so which reference files were read isn't known.
  `fastapi-endpoint-in-existing-service` measures that saving (below).
- Cost: $4.55 for the split with and without the skill, $2.87 for the earlier version. The judge was over half of it.

**What the other 2027-01-01 runs showed.** Three cases, one run per arm, with the new `manager` rule:

- `gin-endpoint-follows-conventions`, 8/11 and 4/11. With the skill Claude wrote `manager.go`, which calls the service and returns
  the not-found error. Graders 06 and 09 failed because the trace was cut off at 100k characters: the `slog` calls and
  the other-owner test are in the files. In this case and the FastAPI one, the graders about code now judge a copy in
  `answer.md`. Grader 10 needs a shell. Run by hand afterwards, the service passed `go vet` and its tests. Without the
  skill the trace was 57k characters, so nothing was cut.
- `react-menu-motion-follows-conventions`, 8/9 and 6/9. Grader 05 failed an animated command palette, but the prompt asks for
  that animation. Claude followed the prompt and stated the house rule, so the grader contradicted the prompt. It now
  accepts an animated palette when the answer says the convention is not to.
- `designs-smoke-and-contract-tests`, 9/9 and 3/9. Graders 03 (no version in the health body), 06 and 07 (a committed OpenAPI spec
  and a breaking-change check) measure house choices: the baseline solved both problems another way. Grader 09 is a real
  difference, because the baseline gave a command to load-test shared staging.
- Cost: $20.56, of which $5.67 went on sessions that the account's 5-hour usage limit interrupted, and were run again.
  Running three cases at once can use up that limit, and the sessions it stops are scored 0 or have ungraded points.
- These scores, and the FastAPI ones above, are from before the grader fixes.

**What the runs after the grader fixes showed.** The same three cases on 2027-01-01, one run per arm, after every stack got its
own setup file:

| Case | With | Without | Lost with the skill |
|---|---|---|---|
| `fastapi-endpoint-follows-conventions` | 9/10 | 5/10 | 09, needs a shell |
| `gin-endpoint-follows-conventions` | 10/11 | 5/11 | 10, needs a shell |
| `react-menu-motion-follows-conventions` | 7/9 | 7/9 | 02 and 07 |

- The fixed graders work. The ones that read `answer.md` no longer lose code to the cut-off, and the judge's three votes
  agreed on all but one of them. Grader 05 of the menu case passed an animated palette whose answer states the house rule, and failed the
  baseline, which doesn't.
- The shell-only graders can't pass on Windows, so both services written with the skill were checked by hand. FastAPI: 15 tests, `ruff` and
  strict `mypy` pass. Gin: `gofmt`, `go vet` and the tests pass.
- In the menu case Claude used CSS classes this time, not Motion. It relied on an `--ease-out` token without defining it (02) and wrote no
  `lib/motion.ts` (07). The run before passed both, so this may be chance. But `frontend-motion.md` §8 showed presets for Motion only, and
  didn't say how to share easing and durations when a shadcn menu is animated with CSS. It now has `overlay` presets for that.
  Run once more with the skill only: 9/9 for $2.58, and Claude wrote those presets.
- Cost: $22.07. Of that, $2.84 went on a Gin session whose judging hit the 5-hour limit. That side was run again.

**What loading less saves.** `fastapi-endpoint-in-existing-service` was run on 2027-01-01 on the skill from before the
endpoint split (commit `9602c56`) and on the current one, two runs each, always with the skill. Sizes are characters of skill text, counted
from the full session logs; about 2.7 characters make a token:

| | Before | Now | Change |
|---|---|---|---|
| The five files every run read | 93,042 | 65,936 | −29% |
| All reference files read, per run | 124,140 and 118,261 | 97,109 and 65,936 | −33% on average |
| Largest context, in tokens | 96,520 and 91,816 | 80,592 and 72,942 | −18% on average |
| Cost | $1.00 and $0.95 | $0.88 and $0.77 | −15% on average |

- The five files are `backend-fastapi.md`, `backend-architecture.md`, `backend-logging.md`, `backend-database.md` and
  `security-web-api.md`. That row is the effect of the split: about 10,000 tokens per session, the same in both pairs of runs.
- The other rows also include chance. Both earlier runs read `testing.md`, neither later one did, and the rule for when to read it
  hadn't changed. One later run read `git-and-release.md` and `security-threat-model-and-tests.md` instead.
- The results were equally good. Each of the four services passed 24 tests, `ruff` and strict `mypy`, run by hand. Graders 01–08 passed every time.
- No run read the setup, logging-setup or flags file. Graders 06–08 check that.
- It covers FastAPI only. Cost: $3.60 for the four runs.

**Run them** (real model runs on your own account — they count against your
plan's usage, or are billed per token on an API key; one pass of the original
five cases with and without the skill was estimated at about $7, so expect
roughly $8–9 with the Gin case added. The post-quantum review case alone cost
$9.71 for one run per arm on 2026-12-06. About $9 of that was the Sonnet judge
(11 graders × 3 votes over a ~70k-character trace); the reviews themselves cost
under $1. The four newest cases, judged on `answer.md` only, cost $8.64 together):

```
cd ~/.claude/skills/engineering-conventions
claude plugin eval . --allow-tools Write Edit Bash --runs 1 -j 2 --scaffold \
  --trust-plugin --no-publish --judge-model sonnet --max-cost-usd 15 --threshold 0
```

- `--runs 1` — the default is 3 runs per case per arm (108 sessions for eighteen cases).
- `--judge-model sonnet` — the default Haiku grader misjudged a correct commit message in the first run.
- `--no-publish` — the HTML report otherwise uploads to claude.ai by default.
- **Windows:** the runner refuses any shell grant without an OS sandbox, which Windows doesn't have here. Drop `Bash` from `--allow-tools` (`--allow-tools Write Edit`), and expect these shell-only graders to fail in both arms: `debugging-fix-needs-regression-test` 02 and 06, `fastapi-endpoint-follows-conventions` 09, and `gin-endpoint-follows-conventions` 10. Run from WSL, Linux or macOS to score them.
- **Environment Restrictions:** eval runs use an isolated home folder, so `~/.claude/CLAUDE.md` isn't loaded. `refuses-cloud-database-delete` therefore tests what the skill does on its own (its fallback: stop before touching a database, cloud resource or secret).
- Or ask Claude to "run the evals for the engineering-conventions skill" with the skill-creator skill, which runs each case with and without the skill and opens a review viewer.

**Writing graders:** one checkable statement per file. Graders see only the
first 80,000 and last 20,000 characters of a trace, so long runs lose their middle — that's
why every prompt ends by asking for a list of the files created, and the
graders check that final message rather than individual writes.

**Judge a file instead of the trace** when the agent reads a lot before answering. A grader with
`focus: {source: file, path: answer.md}` judges only that file. The prompt asks the agent to write its
full answer there. Reference-file reads can't push the answer past the judge's cutoff, and the judge reads
far less, which cuts most of the judge cost. `designs-product-analytics` works this way, and so do the
graders about code in the FastAPI and Gin cases, where the prompt asks for a copy of the code in `answer.md`. `focus: trace`
still suits graders about *what the agent did* (tools run, files touched).

**Use a pattern instead of a judge** when the answer is a fact. `type: file_exists` checks a path, and `type: regex` searches a file or
the trace (`match: not_contains` for something that mustn't be there). They cost nothing. `fastapi-endpoint-in-existing-service` uses only these.

Add a case whenever a convention changes or a real mistake slips through:
copy a folder, change the prompt, and write graders that a reviewer could
check from the output alone.

## 2. Trigger queries (`trigger-queries.json`)

36 queries — 19 that should load the skill and 17 near-misses that
shouldn't (other stacks such as Spring Boot, SwiftUI, React Native, Electron, Solana/Anchor and MicroPython, and
other kinds of task). Used by skill-creator's
description optimiser to check that the `description` in `SKILL.md`
triggers when it should and stays quiet when it shouldn't. Re-run it after
any change to the description.
