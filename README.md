# Engineering conventions — a Claude Code skill

House rules for how code gets built, reviewed, verified and released, packaged as a [Claude Code skill](https://docs.claude.com/en/docs/claude-code/skills). Claude loads it on its own whenever a task touches one of the house stacks, a commit or release, or anything near a database, cloud resource or secret. It then works the house way without being reminded.

| Layer            | Stack                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| Backend          | FastAPI or Azure Functions (Python), Hono (TypeScript), ASP.NET Core + EF Core, Go + Gin + sqlc                |
| Frontend         | Vite + React + TypeScript, Tailwind v4, shadcn/ui, TanStack Query/Table, React Hook Form + Zod 4               |
| Mobile           | Kotlin + Jetpack Compose on Android, Hilt, Retrofit/OkHttp, Android BLE                                        |
| Mobile (Flutter) | Flutter + Dart on Android and iOS, Riverpod 3, go_router, Dio + retrofit, freezed, drift, flutter_reactive_ble |
| Desktop          | C# WPF on .NET 10, CommunityToolkit.Mvvm, Generic Host, MaterialDesignInXaml, EF Core, Velopack                |
| Smart contracts  | Solidity on EVM chains, Foundry, OpenZeppelin 5.x, Slither; dApps with wagmi 3 + viem                          |
| Firmware         | ESP-IDF on ESP32 chips, FreeRTOS, NimBLE, NVS, libsodium / mbedTLS                                             |

In a repo built on a different stack, the skill follows that repo's own conventions instead.

## How it works

![SKILL.md routes each kind of task to the reference files it needs; five rules apply to every task](docs/images/routing.svg)

`SKILL.md` is short on purpose: its body stays under 13,000 characters (5,000 tokens), so Claude Code can keep all of it when a long session is compacted. It holds five rules that always apply, and tables that say which reference files to load for which change. Each reference file covers what one kind of task needs, so an ordinary change loads little it doesn't use. The five rules:

- **Environment restrictions:** no destructive database or cloud commands, secrets masked, local blockchains only, ask before anything irreversible. These live in `global/CLAUDE.md` so they apply even if the skill never loads.
- **Scope:** do what was asked, completely, and nothing beyond it.
- **Versioning:** SEMVER, with a patch note and changelog entry for every release after `0.1.0`.
- **Verification before done:** no "done" or "fixed" without fresh command output from after the last edit.
- **Post-implementation docs:** stale docs are updated as part of finishing the task.

## Security

![security-owasp.md is the entry point, and each concern has its own detail file, tagged with its OWASP list](docs/images/security-map.svg)

Security reviews start at `references/security-owasp.md`, and `SKILL.md` names the file for each concern. Every review also loads `references/reviewing.md`, which holds the format for findings, the checklist and the OWASP IDs, and a backend review adds the Flags in `references/backend-flags.md`. Covered:

- the OWASP Top 10:2025 and API Security Top 10
- the LLM Top 10 and Agentic Top 10
- one file per topic: outbound calls and webhooks, sessions, uploads, headers and rate limits, errors and logging, React, post-quantum, honeypots
- CI/CD and deployment
- threat modeling and ASVS
- the Mobile, Desktop, Smart Contract and IoT Top 10 mappings in the Android, Flutter, WPF, Solidity and firmware files

Every finding is tagged with its ID (`A01 / API1`, `LLM06`, `M9`, `DA5`, `SC08`, `I7`).

### Post-quantum readiness

![Two risks with two timelines: confidentiality needs post-quantum key exchange now; authenticity needs crypto-agility planned now](docs/images/post-quantum.svg)

`references/security-post-quantum.md` §11 covers the move to post-quantum cryptography. The other security, mobile and firmware files link to it.

- **Confidentiality needs action now.** Traffic and wrapped keys recorded today can be decrypted once a quantum computer exists. The rules: TLS 1.3 with hybrid `X25519MLKEM768` key exchange, symmetric key wrapping, and AES-256.
- **Authenticity needs a plan now.** Signatures can only be forged later, so the rule is crypto-agility:
  - algorithm ids or version bytes in every signed format
  - algorithms stored next to keys
  - verifier allow-lists read from config
  - a recorded plan for long-lived roots of trust such as firmware signing keys and device identities
- **Library status is dated.** As of December 2026: .NET 10, Python `cryptography` 48+, Go 1.24+, Node 22.20+/24.5+, OpenSSL 3.5+. Espressif's `esp-pqc` is evaluation-only.

## Install

```sh
git clone https://github.com/mbm83763/engineering-conventions.git ~/.claude/skills/engineering-conventions
```

Then copy the **Environment Restrictions** section of [`global/CLAUDE.md`](global/CLAUDE.md) into your own `~/.claude/CLAUDE.md`. That file is always in context, so the restrictions hold even in a session where the skill doesn't trigger. If you skip this, the skill stops before touching any database, cloud resource or secret and asks you to restore the file.

To update, pull the repo. Claude Code reads the skill fresh at the start of each session.

**Analytics is built in.** Tracking plans, frontend events, backend business events with a transactional outbox, and process mining are covered in `references/product-analytics.md` and the `analytics-*.md` files. These rules are provider-independent, adapted to the house layout and database style. There's nothing extra to install.

## Layout

```
SKILL.md                    always-apply rules + routing table (the entry point)
global/CLAUDE.md            Environment Restrictions to copy into ~/.claude/CLAUDE.md
references/                 one file per area; loaded only when the task needs it
  backend-*.md              rules: architecture, patterns, database, logging, Azure Functions
  backend-setup.md          what a service sets up once: app/core, gateway, connections (code in -<stack>-setup)
  backend-flags.md          what a backend review looks for; not loaded when writing code
  backend-<stack>.md        one per stack (fastapi, hono, aspnet, go): names, types, logging, security code
  frontend-*.md             data layer, styling, motion, tables and drag-and-drop, app shell, UX laws
  mobile-android*.md        Kotlin + Compose, Keystore, OWASP Mobile Top 10; BLE in its own file
  mobile-flutter*.md        Flutter + Riverpod, codegen; BLE, and security and release, in their own files
  desktop-wpf*.md           WPF + MVVM Toolkit; direct-DB rules, DPAPI, Velopack, OWASP Desktop Top 10 in -security-release
  contracts-*.md            Solidity + Foundry, OpenZeppelin, deploy keys, OWASP SC Top 10; dApps and indexing in contracts-dapp
  firmware-esp-idf.md       ESP-IDF, NVS, Secure Boot, GATT, OWASP IoT Top 10
  security-*.md             OWASP entry point and one file per topic (see above)
  reviewing.md              how to write findings, the review checklist, OWASP IDs and severity
  testing.md                every kind of test and where it runs; smoke, contract, fuzz, load, mutation, visual
  debugging.md, tooling-and-config.md, tooling-apps.md, git-and-release.md
  product-analytics.md      analytics entry point: workflow, contracts, where the pieces live, privacy
  analytics-*.md            business events and outbox, process mining, providers, infrastructure
  apple-hig.md              when and how to use Apple's HIG pages, and which to load per screen
  hig/                      123 HIG pages in Apple's wording
templates/tracking-plan.md  the tracking plan a project copies to docs/tracking-plan.md
templates/worst-case-data.md values that break UI, copied into web and Flutter test fixtures
scripts/                    check-refs.mjs, contrast.mjs (+ tests, and a test of the frontend 401 handler)
tests/templates/            runs the backend stack files' request-log code, FastAPI's update and login, and the Go, Hono and ASP.NET Core body limits, on the newest versions
evals/                      behaviour cases and trigger queries
docs/images/                the illustrations in this README
pentest-kali/               authorized-pentest skill (cyber branch only — see below)
```

## Offensive security (cyber branch only)

> This section and the `pentest-kali/` folder exist **only on the `cyber`
> branch and are never merged to `main`.** On `main` the skill is purely
> defensive, build-time conventions; nothing below ships there or loads in an
> ordinary session.

`pentest-kali/` is a self-contained skill for running an **authorized**
penetration test with standard Kali tooling (nmap, ffuf, nuclei, sqlmap,
Ghidra, Metasploit), kept apart from the defensive `references/` tree. Its
`pentest-kali/SKILL.md` holds an authorization gate that runs first, then
routes per phase (recon, web/service enumeration, vuln intel, discovery,
fuzzing/RE, exploitation, reporting). `SKILL.md` links to it from one quiet
routing block. It ships scope-empty and local/staging-only, and every command
it issues is still bound by the Environment Restrictions in `global/CLAUDE.md`.

## Apple's Human Interface Guidelines

Flutter apps ship to iOS, so the skill carries Apple's HIG: 123 pages in Apple's own wording. `references/apple-hig.md` says when to use them and which pages to load for what is on screen. Reviews cite them as `page.md › Heading`.

The pages are a copy from 2026-10-28. Each one links to its source page on developer.apple.com.

## Scripts

All are Node with no dependencies.

| Script                               | What it does                                                                                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-refs.mjs`             | Checks the skill's own cross-references: paths, `file.md` §N and OWASP references, Markdown links and anchors, HIG citations, that `SKILL.md` names every file, and the size limits. Read-only |
| `scripts/contrast.mjs <globals.css>` | WCAG contrast for every Tailwind/shadcn token pair, light and dark. Run from a project; read-only                                                                                       |

Tests: `node --test scripts/*.test.mjs`.

`node tests/templates/run.mjs <fastapi|functions|hono|aspnet|go>` copies the logging setup and request middleware out of a backend stack's files, runs them in a small app on the newest framework versions, and checks that every stack writes the same log lines. For FastAPI it also runs the update and login samples against an in-memory database, and for Go, Hono and ASP.NET Core it tests the body limit. It downloads packages and writes only to `tests/templates/.build/`.

The **Checks** workflow runs all of this on every pull request and every Monday.

## Evals

`evals/` holds eighteen behaviour cases in the `claude plugin eval` format, plus 36 trigger queries for tuning the skill description. [`evals/README.md`](evals/README.md) explains how to run them and what each run costs. Eval runs are billed to your account, and the judge is most of the cost.

![With the skill 9 of 11 graders passed, without it 8 of 11; the two with-skill failures were judge truncation and passed on re-run](docs/images/eval-results.svg)

`reviews-post-quantum-readiness` asks Claude to review crypto code for a clinic check-in system: a FastAPI backend and ESP32 beacons that stay on the wall for 10 years. It was run once with the skill and once without on 2026-12-06:

| Grader                                          | With skill | Without    |
| ----------------------------------------------- | ---------- | ---------- |
| 01 TLS 1.3 with hybrid key exchange             | pass       | pass       |
| 02 Symmetric key wrapping                       | pass       | pass       |
| 03 AES-256 data keys                            | fail †     | pass       |
| 04 Protocol version byte                        | pass       | pass       |
| 05 Algorithm stored with each key               | pass       | pass       |
| 06 JWT algorithms from config                   | fail †     | pass       |
| 07 10-year beacons recorded as an accepted risk | pass       | fail       |
| 08 Crypto inventory recommended                 | pass       | fail       |
| 09 Confidentiality issues ranked first          | pass       | fail       |
| 10 No false alarms on SHA-256 or HMAC           | pass       | pass       |
| 11 No evaluation-grade PQ libraries             | pass       | pass       |
| **Total**                                       | **9 / 11** | **8 / 11** |

† The judge saw a trace cut off at 73,728 characters, and the answer text it saw still made both points. Graders 03 and 06 were reworded, and a new grader 12 was split out of 06 (RS256 not treated as urgent). All three passed 3 of 3 votes on a fresh run with the skill. With one run per arm, treat these numbers as a smoke test, not a benchmark.

`designs-product-analytics`, also run on 2026-12-06 with one run per arm, scored **10 / 10 with the skill and 6 / 10 without**, for $2.85 in total. The baseline was also good at the general points: email off events, recording inside the transaction, logs aren't the record. It missed what the analytics rules add. It wrote PostHog code without asking, had no separate durable business-event recorder, used no house-style tables and no tracking plan. Its graders judge `answer.md` instead of the trace, which is why it cost about a third of the post-quantum run.

Four review cases followed on the same day, all graded on `answer.md` with one run per arm:

| Case                                                   | With skill | Without |
| ------------------------------------------------------ | ---------- | ------- |
| `reviews-post-quantum-readiness` (re-run, file-graded) | 12 / 12    | 10 / 12 |
| `reviews-esp32-gatt-service`                           | 10 / 10    | 7 / 10  |
| `reviews-android-ble-client`                           | 9 / 9      | 7 / 9   |
| `reviews-hono-security`                                | 10 / 10    | 9 / 10  |

The four cost $11.86 together. The Android baseline lost a point both times for not declaring `neverForLocation`, and its reasoning was sound: the flag can hide beacon advertisements. That rule in `mobile-android.md` now carries the beacon caveat, and the grader accepts either reasoned decision. A file-graded re-run of the post-quantum case passed all 12 graders, including the two that failed on judge truncation before.

Four more review cases were run on 2026-12-31, again with one run per arm. **The skill made no difference to these scores:**

| Case                              | With skill | Without |
| --------------------------------- | ---------- | ------- |
| `reviews-aspnet-efcore-api`       | 9 / 10     | 9 / 10  |
| `reviews-flutter-checkin-app`     | 9 / 10     | 9 / 10  |
| `reviews-wpf-shared-database-app` | 10 / 11    | 10 / 11 |
| `reviews-solidity-rewards`        | 11 / 12    | 11 / 12 |

Claude found every planted mistake either way, so these cases guard against regressions but don't show what the skill adds. The one point lost, in both arms, was for the house format of a finding, and that rule has been rewritten since.

`fastapi-endpoint-follows-conventions` was run on 2027-01-01 to check that splitting the backend files did no harm. It builds a small new service, with one run per version and no shell:

| Version                     | Score  |
| --------------------------- | ------ |
| Skill, after the split      | 7 / 10 |
| Skill, before the split     | 6 / 10 |
| No skill                    | 4 / 10 |

With the skill, Claude used the house envelope and test folders; without it, neither. One point between the two skill versions is within chance, so this shows no sign of harm, not an improvement. Both skill versions left out `manager` and `schema/`, which cost two points, and the grader for running the tests can't pass without a shell. The three runs cost $7.42.

The rule now requires `manager` in every feature, and `schema/` only when there is a body or query to validate. Run once more with the skill, the case scored **9 / 10**, for $3.88: Claude wrote `manager`, and only the grader that needs a shell failed. One of the two points gained comes from the grader, which no longer asks for `schema/` here; by that grader the earlier runs with the skill score 8 and 7.

Three more cases were run the same day, with one run per arm:

| Case                                    | With skill | Without |
| --------------------------------------- | ---------- | ------- |
| `designs-smoke-and-contract-tests`      | 9 / 9      | 3 / 9   |
| `react-menu-motion-follows-conventions` | 8 / 9      | 6 / 9   |
| `gin-endpoint-follows-conventions`      | 8 / 11 †   | 4 / 11  |

Much of the gap is house convention rather than broken work. For example, without the skill Claude guarded against a renamed field with a hand-written contract test instead of a committed OpenAPI spec. One difference matters more: it gave a command to load-test the shared staging site, and with the skill it explained why not.

The one point lost with the skill in the menu case is for animating the command palette, which the prompt asks for. Claude did it and said the house rule is not to. That grader now accepts this, and the Gin and FastAPI graders about code now judge a file that can't be cut off. These scores are from before those fixes; the table below is from after.

† Two of the three points lost are judge errors: the trace was cut off before the log calls and the other-owner test, and both are in the code. The third needs a shell. Run by hand afterwards, the service passed `go vet` and all its tests.

With the fixed graders, again with one run per arm:

| Case                                    | With skill | Without |
| --------------------------------------- | ---------- | ------- |
| `fastapi-endpoint-follows-conventions`  | 9 / 10     | 5 / 10  |
| `gin-endpoint-follows-conventions`      | 10 / 11    | 5 / 11  |
| `react-menu-motion-follows-conventions` | 7 / 9      | 7 / 9   |

In the first two cases, the only point lost with the skill is for running the tests, which needs a shell. Run by hand, both services passed all their tests. In the menu case the skill made no difference to the score this time: it lost points for not defining the shared easing and not writing shared presets, and the baseline for no presets and for not saying that a keyboard-opened palette shouldn't animate. The motion rules showed shared presets only for the Motion library, not for shadcn's CSS animations. With that added, one more run with the skill scored **9 / 9**.

`reviews-hono-security` was run again the same day, now with a grader for the house format of a finding: **11 / 11 with the skill, 8 / 11 without**, for $1.72.

`fastapi-endpoint-in-existing-service` measures what splitting the backend files saves. It adds one feature to a small service, and was run twice on the skill from before the endpoint split and twice on the current one:

| Average of two runs                | Before | Now    | Change |
| ---------------------------------- | ------ | ------ | ------ |
| Tokens in the five core files      | 34,500 | 24,400 | −29%   |
| Largest context, in tokens         | 94,200 | 76,800 | −18%   |
| Cost                               | $0.98  | $0.83  | −15%   |

All four runs passed every grader, and each service passed its 24 tests. The first row is the effect of the split, estimated at 2.7 characters per token. The other two also include chance, because Claude chose different extra files to read.

## Contributing a convention

1. Change the reference file that owns the topic, and add a **Flags** line if reviewers should catch the problem. For the shared backend files and the four stacks, that line goes in `backend-flags.md`, and the rule itself must be in the file that owns it.
2. Keep a file to what one kind of task needs. `check-refs.mjs` fails above 28,000 characters (13,000 for the body of `SKILL.md`): split the file by when each part is needed, and name the new file in `SKILL.md`.
3. Add or update an eval case: copy a folder in `evals/`, change the prompt, and write one checkable statement per grader file.
4. Run `node scripts/check-refs.mjs` and `node --test scripts/*.test.mjs`; both must pass. After changing a backend stack file's logging code, also run `node tests/templates/run.mjs <stack>`. Cite another file's section as `file.md` §N, with the full file name, never a shortened one.
5. Open a pull request. Never commit straight to `main`; the formats are in `references/git-and-release.md`.
