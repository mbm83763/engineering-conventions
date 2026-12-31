---
name: engineering-conventions
description: House conventions for FastAPI, Azure Functions, Hono, ASP.NET Core/EF Core and Go (Gin) backends, React + TypeScript frontends, Jetpack Compose Android apps (BLE), Flutter (Dart, Riverpod) on Android/iOS, WPF (C#) desktop apps, Solidity (Foundry) smart contracts and dApps, and ESP-IDF firmware on ESP32 — architecture, API design, database, logging, tooling/config, UX, accessibility, performance, OWASP security (web, API, LLM, mobile, desktop, smart contract, IoT), crypto (incl. post-quantum), analytics/event tracking, debugging, proof before done, and git/release (SEMVER, changelog, PRs). Use when writing, reviewing, scaffolding or debugging code in these stacks (endpoints, pages, forms, queries, prompts, auth, secrets, tracked events), when committing, opening a PR, bumping a version, or finishing work, and before anything touching a database, cloud resource, or secret. Trigger even on short asks like "add an endpoint", "fix this bug", "bump the version", or "done", and infer the stack from context.
---

# Engineering Conventions

This skill encodes one person's standing house rules for how backend and
frontend code gets built, how work is verified and released, and how the
local dev environment is used. Apply it any time the current task touches
these areas — don't wait to be reminded.

## Environment Restrictions (always apply)

The Environment Restrictions — databases, cloud resources, secrets and
masking, irreversible or outward-facing actions (force-push, publishing,
deploys, live third-party side effects, local data loss, permanent hardware
changes such as eFuse burns), blockchains and wallet keys (local chains only),
and what to do
when a task seems to need a restricted action — live
in **one place: `~/.claude/CLAUDE.md`**, which is always in context, so they
never depend on this skill triggering. Every reference to "the Environment
Restrictions" or "the masking rule" in this skill means that section.

If that section isn't in context in this session (for example, the skill was
copied to another machine without the CLAUDE.md), stop before running
anything that touches a database, a cloud resource, or a secret, and ask the
user to restore it.

---

## Scope (always apply)

Do what was asked, completely, and nothing beyond it.

- **No unrequested features, refactors, or files.** Don't add config options, abstractions, patterns, tests for unrelated code, or new docs that the task didn't ask for (`backend-architecture.md` → "Read this first" applies the same rule to patterns).
- **Adjacent problems get reported, not fixed.** A bug, smell, or outdated dependency found along the way goes in the final message as a suggestion, unless it blocks the task or the user has asked for cleanup.
- **Required by the conventions is not "extra".** A missing control on a real security boundary, a regression test for a bug fix, a log event, a changelog entry — these are part of doing the task the house way, not scope creep.
- **When the right scope is unclear, ask** before building, rather than guessing big.

---

## Versioning & Documentation Policy (always apply)

Follow **Semantic Versioning** (MAJOR.MINOR.PATCH) always.

**Greenfield projects (first build, no prior release):**
- Do NOT create a changelog or patch notes.
- Instead write project documentation (README.md and/or `docs/`) covering purpose, setup, usage, and architecture.
- Release the initial version as `0.1.0`.

**After the initial release (any subsequent patch or feature addition):**
- Create a patch note at `docs/patch-notes/<version>.md` describing what changed and why — not just a diff. Template: `references/git-and-release.md` §4.
- Append a short summary of that patch note to `CHANGELOG.md`, newest first, linking the patch note. Format: `references/git-and-release.md` §5.
- Bump the version per SEMVER:
  - **PATCH** (`0.1.x`) — bug fixes, chores and refactors, no API/behavior changes
  - **MINOR** (`0.x.0`) — new backwards-compatible features
  - **MAJOR** (`x.0.0`) — breaking changes
- Never skip the changelog update once the project has passed `0.1.0`. The one exception is a docs-only change, which gets no version, patch note or changelog entry.
- A version on an open PR is only proposed; merge order decides the final number. With several PRs open, bump the files only when a PR is next to merge: `references/git-and-release.md` §3.

**Version source of truth — check before writing any patch note:**
- Look for a `SEMVER` or `VERSION` file at the project root (also check for `SEMVER.md`/`VERSION.txt` variants).
- If one exists, it is the single source of truth: update it with the new version as part of the same change, and keep the changelog entry and patch note in sync with that value.
- Also update any other place that hard-codes the version (e.g. `package.json`, `pyproject.toml`, `.csproj`, `app/__init__.py`) if it isn't already derived from that file.
- If none exists, bump the version in the project's existing manifest and don't create a new file unprompted.

Commits and PRs follow `references/git-and-release.md`. The agent still
commits, pushes, or opens a PR only when the user asks.

---

## Verification Before Done (always apply)

Never say a change is done, fixed, working, or passing without **fresh
evidence** from this session, run **after the last edit**. This comes before
the docs check and the version bump.

1. **Pick the commands that prove the claim** — prefer the project's own `check` script (`references/tooling-and-config.md` §1), then `package.json` scripts, `Makefile`, or `.vscode/tasks.json`:

   | Stack | Minimum |
   |---|---|
   | Python | `pytest` (the affected tests, then the full suite), `ruff check`, `ruff format --check`, `mypy` |
   | TypeScript (Hono) | `tsc --noEmit`, `vitest run`, `eslint` |
   | C# (.NET) | `dotnet build` (warnings read, not skipped), `dotnet test`, `dotnet format --verify-no-changes` |
   | Go (Gin) | `gofmt -l .` (must print nothing), `go vet ./...`, `golangci-lint run`, `go test -race ./...` |
   | Frontend | `tsc --noEmit`, `vitest run`, `eslint`, `vite build`; Playwright for a change to a critical flow; `node <this skill>/scripts/contrast.mjs src/globals.css` when colour tokens change (`frontend-ui-interaction.md` §7) |
   | Android (Kotlin) | `./gradlew check assembleDebug` (lint, detekt/ktlint, unit tests); `connectedCheck` for instrumented/Compose UI tests when an emulator or device is attached |
   | Flutter (Dart) | `dart format --output=none --set-exit-if-changed .`, `flutter analyze --fatal-infos`, `flutter test`; `flutter test integration_test` when an emulator or device is attached; `flutter build apk --debug` when the Android host changed. iOS builds need macOS — on Windows, report them as unverified with the exact command |
   | WPF (.NET desktop) | `dotnet build -warnaserror` (warnings read, not skipped), `dotnet test`, `dotnet format --verify-no-changes`; the FlaUI suite (`tests/<App>.UiTests`) when an interactive desktop session is available. Visual layout, installer and update behaviour need a human — report them as unverified with the exact steps |
   | Solidity (Foundry) | `forge fmt --check`, `forge build` (lint runs with it; warnings read), `forge test` (unit, fuzz and invariant), `slither .`, `forge snapshot --check`. Fork tests need an RPC URL — when none is configured, report them as unverified. Anything on a testnet or mainnet is the user's to run (Environment Restrictions) |
   | Firmware (ESP-IDF) | `idf.py build` (warnings read, `-Werror` on project components), host-target Unity tests (`idf.py --preview set-target linux` build of the test app); on-device behaviour (BLE, radio, power, flashing) needs a human — report it as unverified with the exact steps |

   For a behaviour change, also exercise it the way a user would — call the endpoint, open the page or run the desktop app against **local** services only (Environment Restrictions). For mobile (Android or Flutter) and firmware, an emulator or host-target test is evidence for logic, never for radio/BLE behaviour on real hardware. For a bug fix, the regression test must have been seen failing before the fix (`references/debugging.md`). A change to an API's shape also runs the contract tests, and the slower kinds (smoke, fuzz, load, mutation, visual) run at the stage `references/testing.md` §2 gives them.
2. **Run them in full** and read the whole output and the exit code — not the last line, not a filtered summary.
3. **Report the evidence** with the claim: what ran and the result (e.g. "`pytest`: 142 passed; `ruff check`: clean").

**Not evidence:** a run from before the last edit; lint or type-check alone for a behaviour claim; "the code looks right"; one test extrapolated to the suite; a subagent's or tool's "success" without checking its output.

**When it can't be verified** — no test setup, the check needs a restricted resource, or it needs a human (visual, device, third-party sandbox) — say so plainly: what wasn't verified, why, and the exact command or steps for the user to run. Never word an unverified change as done ("should work", "this fixes it").

**When a check fails**, report the failure with its output. Don't call the work done with failures outstanding, and don't separate "my" failures from pre-existing ones without showing which were already failing before the change.

---

## Post-Implementation Documentation (always apply)

Once an implementation is complete and working — the code changed, tests
pass, the feature/fix does what it was meant to do, all shown by the
Verification Before Done evidence above — check whether any
existing docs now describe stale behavior, and update them as part of
finishing the task, not as a separate follow-up:

- **Architecture docs** (`docs/architecture/**`, ADRs, diagrams) — if the
  change alters a data flow, a component's responsibilities, an algorithm's
  behavior, or anything a diagram/description in these docs depicts.
- **Reference docs** (`docs/reference/**`, config tables, API reference) — if
  the change adds/removes/renames a config value, endpoint, parameter, or
  public interface.
- **README.md** — if the change affects setup, usage, configuration, or the
  project's top-level description.
- **Guides** (`docs/guides/**`) — if the change affects a documented
  workflow (testing, deployment, contribution steps).

Don't update docs speculatively for unrelated areas, and don't rewrite
sections that are already accurate just because the file was touched — the
[Scope](#scope-always-apply) rule above, applied to docs. If a change has no
doc impact (an internal refactor with no behavior change, a one-off script),
say so explicitly rather than silently skipping the check.

This is a habit to apply every time, not a task that needs to be asked for —
treat "update the docs" as implicit in "the implementation is done."

---

## Stack coverage

| Layer | Stack |
|---|---|
| Backend | Python (FastAPI, or Azure Functions), TypeScript (Hono), .NET (ASP.NET Core + EF Core), Go (Gin + sqlc + goose, PostgreSQL / SQL Server / SQLite) |
| Frontend | Vite + React + TypeScript, Tailwind CSS v4, shadcn/ui, TanStack Query/Table, Axios, React Router 8 (data mode), React Hook Form + Zod 4, Zustand, Motion, dnd-kit, Sonner |
| Mobile | Kotlin + Jetpack Compose (Android), ViewModel + StateFlow, Hilt, Retrofit/OkHttp + kotlinx.serialization, Android BLE |
| Mobile (Flutter) | Flutter + Dart on Android and iOS, Riverpod 3 (riverpod_generator), go_router + go_router_builder, Dio + retrofit, freezed + json_serializable, drift, flutter_secure_storage, flutter_reactive_ble, pigeon, gen-l10n |
| Desktop | C# WPF on .NET 10 (`net10.0-windows`), CommunityToolkit.Mvvm, Generic Host DI, MaterialDesignInXaml, typed `HttpClient` clients, EF Core (SQLite locally; direct PostgreSQL / SQL Server for internal tools), Serilog file logging, Velopack |
| Smart contracts | Solidity 0.8 (pinned) on EVM chains, Foundry (forge, cast, anvil), OpenZeppelin Contracts 5.x, Slither; dApps with wagmi 3 + viem 2 in the React frontend; backend chain reads and indexing with viem |
| Firmware | ESP-IDF (C) on ESP32-family chips, FreeRTOS, NimBLE, NVS, libsodium / mbedTLS |

## How to use this skill

1. **Always apply, no lookup needed:** [Environment Restrictions](#environment-restrictions-always-apply), [Scope](#scope-always-apply), [Versioning & Documentation Policy](#versioning--documentation-policy-always-apply), [Verification Before Done](#verification-before-done-always-apply), and [Post-Implementation Documentation](#post-implementation-documentation-always-apply) above. They come first in this file because they must never be skipped: after a long session is compacted, Claude Code keeps only the start of a skill.
2. **Load the relevant reference file** before scaffolding or reviewing code in a given area — the reference files are the source of truth, not memory:
   - **Backend** — the rule files below, **plus the one file for the project's stack** (names, gateway, database types, logging setup, security code): `references/backend-fastapi.md`, `references/backend-hono.md`, `references/backend-aspnet.md` or `references/backend-go.md`. Never load another stack's.
     - Routes, services, repositories, migrations, API design, design patterns, SOLID, transactions, test layout → `references/backend-architecture.md`
     - Python on Azure Functions (trigger functions instead of FastAPI) → `references/backend-function-apps.md`, alongside `backend-architecture.md` and `backend-fastapi.md`
     - Tables, columns, keys, indexes, queries → `references/backend-database.md`
     - Any change that adds a route, service, adapter, job, or log call → `references/backend-logging.md`
   - **Frontend**
     - Folder structure, layering, routing, TanStack Query, forms, Zustand, typing → `references/frontend-data-layer.md`
     - Styling, Tailwind/shadcn tokens, typography, repeated cards, motion, drag-and-drop, tables → `references/frontend-ui-interaction.md`
     - Shell, settings, loading states, destructive actions, testing, error boundaries, naming, responsive scope → `references/frontend-app-shell-and-quality.md`
     - Any page, form, flow, menu, or toolbar, or a UX / accessibility / performance review → `references/frontend-ux.md`, alongside the other frontend file(s)
   - **Mobile (Android)**
     - Any Kotlin/Compose screen, ViewModel, API client, token storage, BLE scan/GATT code, or Android build config → `references/mobile-android.md` (plus `frontend-ux.md` for UX laws and accessibility, which apply to screens too)
   - **Mobile (Flutter)**
     - Any Dart/Flutter widget, Riverpod provider or controller, go_router route, Dio/retrofit client, token storage, BLE code, drift database, pigeon channel, code generation, or flavor/build config → `references/mobile-flutter.md` (plus `frontend-ux.md` for UX laws and accessibility). For anything under the app's `android/` folder (manifest, `network_security_config.xml`, exported components, Gradle, signing) → also `references/mobile-android.md`
     - An iOS or macOS screen, or a design review against Apple's guidelines → also `references/apple-hig.md`, which routes to Apple's HIG pages in `references/hig/`
   - **Desktop (WPF)**
     - Any WPF window, view, ViewModel, command, navigation or dialog, Generic Host setup, typed `HttpClient`, token storage, EF Core context (local SQLite or a shared database), logging, Velopack packaging or update, or `.csproj`/`app.manifest` change in a WPF app → `references/desktop-wpf.md` (plus `frontend-ux.md` for UX laws and accessibility). When the app queries a shared database directly → also `references/backend-database.md` and `references/backend-aspnet.md` §2
   - **Smart contracts (Solidity)**
     - Any Solidity contract, interface, Foundry test or script, `foundry.toml`, deployment, upgrade, or audit prep → `references/contracts-solidity.md`
     - A dApp page or hook (wallet connection, contract reads/writes, approvals, wagmi/viem) → `references/contracts-solidity.md` §9, alongside the frontend file(s)
     - Backend code that reads the chain, indexes events, or verifies a wallet login → `references/contracts-solidity.md` §8, alongside `backend-architecture.md` and `backend-database.md`
   - **Firmware (ESP-IDF)**
     - Any ESP32 component, task, BLE advertising/GATT service, NVS/key storage, partition table, or `sdkconfig` change → `references/firmware-esp-idf.md`
   - **Any stack**
     - Debugging — a bug report, failing or flaky test, error, wrong result, "it's broken" → `references/debugging.md`, before changing any code
     - Which kinds of tests a change needs and where each runs; smoke, contract (OpenAPI drift, breaking changes, conformance), property-based and fuzz, load and performance, mutation, visual regression → `references/testing.md`
     - Project setup, linters, formatters, type checkers, settings/env vars, feature flags → `references/tooling-and-config.md`
     - Branch names, commit messages, PR descriptions, patch notes, changelog entries → `references/git-and-release.md`
     - Analytics or telemetry, event tracking, tracking plans, backend business events and the outbox, funnels, process mining and bottlenecks → `references/product-analytics.md` (workflow, contracts, where the pieces live, logs vs business events, privacy), which routes to the `analytics-*.md` detail files and `templates/tracking-plan.md`
     - Security in any layer (auth, access control, input/output, crypto, secrets in code, webhooks, uploads, dependencies, LLM prompts/tools/agents, or any security review) → start at `references/security-owasp.md`, which routes to:
       - Endpoints, queries, auth, adapters, webhooks → `references/security-web-api.md`
       - Prompts, model calls, tools, sub-agents, memory, retrieval → `references/security-llm-agentic.md`
       - Passwords, sessions, uploads, headers/CSP, rate limits, errors, security logging, secrets in code, React/Vite security, untrusted XML/document/CSV parsing (XXE, formula injection), post-quantum readiness and crypto-agility (TLS 1.3 hybrid key exchange, key wrapping, algorithm ids, crypto inventory), honeypots and decoy credentials (optional) → `references/security-topics.md`
       - CI/CD pipelines, pipeline secrets, container images, Azure App Service config, edge/request smuggling → `references/security-cicd-and-deploy.md`
       - Threat model before building, ASVS depth, security tests, scanners → `references/security-threat-model-and-tests.md`
       - Android app security (token storage, network config, exported components, BLE) → `references/mobile-android.md` §4–6, §11 (OWASP Mobile Top 10)
       - Flutter app security (secure storage, iOS ATS, TLS adapter, deep links, WebViews, BLE, platform channels, release hardening) → `references/mobile-flutter.md` §4–6, §9, §12 (OWASP Mobile Top 10), plus `references/mobile-android.md` §5 for the Android host
       - WPF app security (direct database access, token storage with DPAPI, secrets in the binary, code signing and updates, process launching, XAML, WebView2, IPC) → `references/desktop-wpf.md` §5, §7, §9–10, §13 (OWASP Desktop App Security Top 10)
       - Smart contract and dApp security (access control, reentrancy, oracles, signatures, upgrades, deploy keys, approvals, indexing and wallet login) → `references/contracts-solidity.md` §3–9, §11 (OWASP Smart Contract Top 10)
       - Firmware security (key storage, flash encryption, Secure Boot, GATT input, OTA) and device protocols → `references/firmware-esp-idf.md` §5–7, §9, §11 (OWASP IoT Top 10)
3. If a task spans layers (e.g. "add an order endpoint and the page for it", or "change the check-in protocol on the beacon, app and API"), load the file for every layer it touches.
4. **Reviewing existing code** — any review, not only one labelled "security": load `references/security-owasp.md` **in addition to** the layer file(s) (for a backend, its stack file too), plus the security detail file(s) it routes to. Use each file's **Flags** lists as checklists, then the consolidated checklist in `security-owasp.md` §3. Tag security findings with their OWASP ID (e.g. `A01 / API1`). Write the findings as in [Review output](#review-output).

### Offensive security — authorized penetration testing (cyber branch only)

Everything above is **build-time, defensive** work: how the house builds and
reviews its own code. Running an **authorized penetration test** against a
target — driving Kali tooling to scan, enumerate, discover, and (where in
scope) exploit, then writing it up — is a different job with its own rails,
and it lives in a self-contained skill under `pentest-kali/`.

- **This section exists only on the `cyber` branch and must never be merged to
  `main`.** It is not part of the loaded skill in an ordinary session. The
  defensive conventions above stand on their own without it.
- When, and only when, the task is to run an authorized pentest on an in-scope,
  **local/staging** target, load `pentest-kali/SKILL.md` and follow its
  authorization gate first, then its per-phase reference files. Do not pre-load
  the phase files; the entry point routes to them.
- It does not replace the defensive files: a finding still maps to the OWASP IDs
  in `references/security-owasp.md` §4, and the remediation a report recommends
  is the defensive convention from the matching `references/security-*.md` file.
- The Environment Restrictions in `~/.claude/CLAUDE.md` still bind every command
  it issues — local/staging only, no public or production targets, nothing
  destructive, exploitation and credential attacks only when the rules of
  engagement explicitly permit.

### Review output

Every review (code, security, design) reports findings the same way:

- **What / Why / Fix.** **What**: the problem at `path:line`, with the measured number when there is one. **Why**: its source, then the reason. **Fix**: the concrete change, in the stack's own API names.
- **Every Why starts with its source, on every finding, not only the security ones.** The source is the OWASP ID for security, the house rule it breaks (`file.md` §N, or `file.md` Flags), or `page.md › Heading` for Apple's guidelines. With no rule behind it, write "Judgment". Before you deliver the review, reread it and add any source that's missing.

  ```
  3. **High: listing 50 orders runs 51 queries** (`orders/repository.py:42`)
     - **Why:** `backend-database.md` §5. Each row loads its customer separately.
     - **Fix:** add `selectinload(Order.customer)` to the list query.
  4. **Low: `data2` doesn't say what it holds** (`orders/service.py:18`)
     - **Why:** Judgment. A reader has to trace the call to find out.
     - **Fix:** rename it to `unpaid_orders`.
  ```
- **Severity on every finding, worst first.** Security findings use the scale in `security-owasp.md` §4. Everything else:
  - **Critical:** data loss, a broken build or release, or an Environment Restrictions breach.
  - **High:** a wrong result, a missing regression test on a fix, or a layering or contract break.
  - **Medium:** convention drift.
  - **Low:** polish.
- **A search hit is a lead, not a finding.** Open the file and confirm what it does before reporting it. Mark anything inferred without running the code as unverified.
- **Numbers, not adjectives.** "4.1:1 against 4.5:1", not "low contrast". "N+1: 51 queries for 50 rows", not "slow". If it can't be measured here, say what measuring it would take.
- **Short when clean.** No Critical or High findings → a one-line summary, the few findings there are, and what works, named specifically so it survives the next change.

### Section numbers

Some files share one running number sequence, so a bare `§N` reference is
unambiguous only within its group. When a reference names no file, use this map:

| Group | File | Sections |
|---|---|---|
| Frontend (one sequence across four files) | `frontend-data-layer.md` | §1–6 |
| | `frontend-ui-interaction.md` | §7–10 |
| | `frontend-app-shell-and-quality.md` | §11–20 |
| | `frontend-ux.md` | §21–29 |
| Backend architecture | `backend-architecture.md` | named sections; "API item N" = the 20 API design conventions |
| Backend stack files (same numbers in all four) | `backend-fastapi.md`, `backend-hono.md`, `backend-aspnet.md`, `backend-go.md` | §1–4 |
| Own numbering (§1 upward, per file) | `backend-function-apps.md`, `backend-database.md`, `backend-logging.md`, `mobile-android.md`, `mobile-flutter.md`, `desktop-wpf.md`, `contracts-solidity.md`, `firmware-esp-idf.md`, `debugging.md`, `testing.md`, `tooling-and-config.md`, `git-and-release.md`, `security-owasp.md`, `security-llm-agentic.md`, `security-topics.md`, `security-cicd-and-deploy.md`, `security-threat-model-and-tests.md`, `product-analytics.md`, `analytics-business-events.md`, `analytics-process-mining.md`, `analytics-providers.md`, `analytics-cloud-options.md` | Always cited with the file name |
| OWASP categories | `security-web-api.md` | A01–A10, API1–API10 |
| | `mobile-android.md` §11 | M1–M10 (Mobile Top 10:2024) |
| | `mobile-flutter.md` §12 | M1–M10 (Mobile Top 10:2024) |
| | `desktop-wpf.md` §13 | DA1–DA10 (Desktop App Security Top 10:2021) |
| | `contracts-solidity.md` §11 | SC01–SC10 (Smart Contract Top 10:2026) |
| | `firmware-esp-idf.md` §11 | I1–I10 (IoT Top 10:2018) |
