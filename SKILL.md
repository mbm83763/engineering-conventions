---
name: engineering-conventions
description: House conventions for FastAPI, Azure Functions, Hono, ASP.NET Core/EF Core and Go (Gin) backends, React + TypeScript frontends, Jetpack Compose Android apps (BLE), Flutter (Dart, Riverpod) on Android/iOS, WPF (C#) desktop apps, Solidity (Foundry) smart contracts and dApps, and ESP-IDF firmware on ESP32 — architecture, API design, database, logging, tooling/config, UX, accessibility, performance, OWASP security (web, API, LLM, mobile, desktop, smart contract, IoT), crypto (incl. post-quantum), analytics/event tracking, debugging, proof before done, and git/release (SEMVER, changelog, PRs). Use when writing, reviewing, scaffolding or debugging code in these stacks (endpoints, pages, forms, queries, prompts, auth, secrets, tracked events), when committing, opening a PR, bumping a version, or finishing work, and before anything touching a database, cloud resource, or secret. Trigger even on short asks like "add an endpoint", "fix this bug", "bump the version", or "done", and infer the stack from context.
---

# Engineering Conventions

House rules for building, verifying and releasing code, and for using the local dev environment. Apply
them whenever a task touches these areas.

## Environment Restrictions (always apply)

The Environment Restrictions (databases, cloud resources, secrets and masking, blockchains and wallet
keys, irreversible or outward-facing actions) live in **one place, `~/.claude/CLAUDE.md`**, which is
always in context. "The Environment Restrictions" and "the masking rule" in this skill mean that section.

If that section isn't in context, stop before running anything that touches a database, a cloud resource,
or a secret, and ask the user to restore it.

## Scope (always apply)

Do what was asked, completely, and nothing beyond it.

- **No unrequested features, refactors, or files.** Don't add config options, abstractions, patterns, tests for unrelated code, or new docs that the task didn't ask for.
- **Adjacent problems get reported, not fixed.** A bug, smell, or outdated dependency found along the way goes in the final message as a suggestion, unless it blocks the task or the user has asked for cleanup.
- **Required by the conventions is not "extra".** A missing control on a real security boundary, a regression test for a bug fix, a log event and a changelog entry are part of the task.
- **When the right scope is unclear, ask** before building.

## Versioning & Documentation Policy (always apply)

Follow **Semantic Versioning** (MAJOR.MINOR.PATCH) always.

**First build, no release yet:** no changelog and no patch notes. Write project documentation instead
(README.md and/or `docs/`: purpose, setup, usage, architecture), and release it as `0.1.0`.

**Every change after that:**
- Write a patch note at `docs/patch-notes/<version>.md`: what changed and why, not just a diff (template: `git-and-release.md` §4). Add a short summary that links to it in `CHANGELOG.md`, newest first (format: `git-and-release.md` §5).
- Bump **PATCH** for bug fixes, chores and refactors with no API or behaviour change, **MINOR** for new backwards-compatible features, **MAJOR** for breaking changes.
- Never skip the changelog. The one exception is a docs-only change, which gets no version, patch note or changelog entry.
- A version on an open PR is only proposed; merge order decides the final number. With several PRs open, bump the files only when a PR is next to merge (`git-and-release.md` §3).

**Where the version lives (check before writing any patch note):**
- A `SEMVER` or `VERSION` file at the project root (or `SEMVER.md`/`VERSION.txt`) is the single source of truth. Update it in the same change, and keep the patch note and changelog in sync with it.
- Also update any other place that hard-codes the version (`package.json`, `pyproject.toml`, `.csproj`, `app/__init__.py`), unless it's derived from that file.
- With no such file, bump the project's existing manifest and don't create a new file unprompted.

Commits and PRs follow `git-and-release.md`. The agent commits, pushes, or opens a PR only when the user asks.

## Verification Before Done (always apply)

Never say a change is done, fixed, working, or passing without **fresh
evidence** from this session, run **after the last edit**. This comes before
the docs check and the version bump.

1. **Pick the commands that prove the claim** — prefer the project's own `check` script (`tooling-and-config.md` §1), then `package.json` scripts, `Makefile`, or `.vscode/tasks.json`:

   | Stack | Minimum |
   |---|---|
   | Python | `pytest` (the affected tests, then the full suite), `ruff check`, `ruff format --check`, `mypy` |
   | TypeScript (Hono) | `tsc --noEmit`, `vitest run`, `eslint` |
   | C# (.NET) | `dotnet build` (warnings read, not skipped), `dotnet test`, `dotnet format --verify-no-changes` |
   | Go (Gin) | `gofmt -l .` (must print nothing), `go vet ./...`, `golangci-lint run`, `go test -race ./...` |
   | Frontend | `tsc --noEmit`, `vitest run`, `eslint`, `vite build`; Playwright for a change to a critical flow; `node <this skill>/scripts/contrast.mjs src/globals.css` when colour tokens change (`frontend-styling.md` §7) |
   | Android, Flutter, WPF, Solidity, ESP-IDF | "Checks before done", at the top of `mobile-android.md`, `mobile-flutter.md`, `desktop-wpf.md`, `contracts-solidity.md` or `firmware-esp-idf.md` |

   For a behaviour change, also use it as a user would: call the endpoint, open the page or run the app, against **local** services only (Environment Restrictions). For mobile and firmware, an emulator or host-target test is evidence for logic, never for radio/BLE behaviour on real hardware. For a bug fix, the regression test must have been seen failing before the fix (`debugging.md`). A change to an API's shape also runs the contract tests; slower kinds (smoke, fuzz, load, mutation, visual) run at the stage in `testing.md` §2.
2. **Run them in full** and read the whole output and the exit code — not the last line, not a filtered summary.
3. **Report the evidence** with the claim: what ran and the result (e.g. "`pytest`: 142 passed; `ruff check`: clean").

**Not evidence:** a run from before the last edit; lint or type-check alone for a behaviour claim; "the code looks right"; one test extrapolated to the suite; a subagent's or tool's "success" without checking its output.

**When it can't be verified** (no test setup, a restricted resource, or a check that needs a human), say so plainly: what wasn't verified, why, and the exact command or steps for the user to run. Never word an unverified change as done ("should work", "this fixes it").

**When a check fails**, report the failure with its output. Don't call the work done with failures outstanding, and don't separate "my" failures from pre-existing ones without showing which were already failing before the change.

## Post-Implementation Documentation (always apply)

Once the work is verified, check whether any existing docs now describe stale behaviour, and update them
in the same task, every time, without being asked:

- **Architecture docs** (`docs/architecture/**`, ADRs, diagrams): a changed data flow, component responsibility or algorithm, or anything else they depict.
- **Reference docs** (`docs/reference/**`, config tables, API reference): a config value, endpoint, parameter or public interface added, removed or renamed.
- **README.md**: setup, usage, configuration, or the top-level description.
- **Guides** (`docs/guides/**`): a documented workflow, such as testing, deployment or contributing.

Don't update docs speculatively, or rewrite sections that are still accurate (Scope).
If a change has no doc impact (an internal refactor, a one-off script), say so.

## Which files to load

The rules above always apply. Everything else is in `references/`. **Before writing or reviewing code, load every row that matches the
change, and only those.** The files are the source of truth, not memory. When a task spans layers (an
endpoint and its page), load the rows for each layer.

**Reviewing existing code**, any review and not only a "security" one: also load `reviewing.md`,
`security-owasp.md` and, for backend or database code, `backend-flags.md`. Check the change against the
**Flags** in each file you load, then the checklist in `reviewing.md` §2, and write the findings as in
`reviewing.md` §1.

### Backend

| The change touches | Load |
|---|---|
| Any backend code | The project's stack file, never another stack's: `backend-fastapi.md`, `backend-hono.md`, `backend-aspnet.md` (EF Core) or `backend-go.md` (Gin + sqlc) |
| Routes, services, repositories, API design, transactions, migrations, test layout | `backend-architecture.md` |
| A new service, `app/core/`, gateway, middleware, database connection | `backend-setup.md`, with `backend-fastapi-setup.md`, `backend-hono-setup.md`, `backend-aspnet-setup.md` or `backend-go-setup.md` |
| An optional folder or design pattern (adapter, strategy, factory, event, command, builder, state machine), SOLID | `backend-patterns.md` |
| Tables, columns, keys, indexes, queries | `backend-database.md`; for SQLite also `backend-database-sqlite.md` |
| A new route, service, adapter or job, or any log call | `backend-logging.md` |
| Python logging setup, request context, Application Insights | `backend-fastapi-logging.md` |
| Python on Azure Functions | `backend-function-apps.md`, with `backend-fastapi.md` |

### Frontend

Vite + React + TypeScript, Tailwind CSS v4, shadcn/ui, TanStack Query/Table, Axios, React Router 8 (data
mode), React Hook Form + Zod 4, Zustand, Motion, dnd-kit, Sonner.

| The change touches | Load |
|---|---|
| Folders, routing, data fetching, forms, Zustand, typing | `frontend-data-layer.md` |
| Any page, form, flow, menu or toolbar; a UX, accessibility or performance review | `frontend-ux.md` |
| Styling, design tokens, typography, repeated cards | `frontend-styling.md` |
| Animation or transitions | `frontend-motion.md` |
| Tables, drag-and-drop | `frontend-tables-dnd.md` |
| App shell, settings, loading states, notifications, destructive actions, tests, error boundaries, naming, responsive scope | `frontend-app-shell-and-quality.md` |

### Apps, contracts and firmware

| The change touches | Load |
|---|---|
| Android (Kotlin + Jetpack Compose), or a Flutter app's `android/` folder | `mobile-android.md`; for a screen, also `frontend-ux.md` |
| Flutter (Dart, Riverpod) | `mobile-flutter.md`; for a screen, also `frontend-ux.md` |
| Flutter tokens, network security, flavors, signing, release | `mobile-flutter-security-release.md` |
| Bluetooth LE in an app | `mobile-android-ble.md` or `mobile-flutter-ble.md` |
| An iOS or macOS screen, or a review against Apple's guidelines | `apple-hig.md`, which picks the pages in `references/hig/` |
| WPF desktop (C#, MVVM Toolkit) | `desktop-wpf.md`; for a window or view, also `frontend-ux.md` |
| WPF database access, tokens, logging, packaging, updates | `desktop-wpf-security-release.md`; for a shared database, also `backend-database.md` and `backend-aspnet.md` §2 |
| Solidity contracts, Foundry tests, deploy scripts, audits | `contracts-solidity.md` |
| A dApp page, or a backend that reads the chain or checks a wallet login | `contracts-dapp.md`, with the frontend or backend rows |
| ESP32 firmware (ESP-IDF, FreeRTOS, NimBLE) | `firmware-esp-idf.md` |

### Any stack

| The task | Load |
|---|---|
| A bug, failing or flaky test, error or wrong result | `debugging.md`, before changing any code |
| Which tests a change needs; smoke, contract, fuzz, load, mutation, visual tests | `testing.md` |
| Project setup, linters, type checkers, settings, env vars, feature flags | `tooling-and-config.md`; for Android, ESP-IDF, Flutter, WPF or Solidity, also its section of `tooling-apps.md` |
| Branches, commits, PRs, patch notes, changelog | `git-and-release.md` |
| Analytics, tracked events, business events, funnels, process mining | `product-analytics.md` first. It says when to add `analytics-business-events.md`, `analytics-process-mining.md`, `analytics-providers.md`, `analytics-cloud-options.md` and `templates/tracking-plan.md` |

### Security

App, contract and firmware security is in those files above. Before building a feature that crosses a
trust boundary, do the threat model (`security-threat-model-and-tests.md` §1–2).

| The change touches | Load |
|---|---|
| Endpoints, queries, access control | `security-web-api.md`, with "Security code" in the stack file |
| Outbound calls, adapters, webhooks, deserializing | `security-integrations.md` |
| Login, JWT, OAuth/OIDC, encryption, signatures, keys | `security-auth-crypto.md` |
| Passwords, sessions, refresh tokens | `security-passwords-sessions.md` |
| Error replies, security events, log scrubbing, secrets in code | `security-errors-logging.md` |
| Security headers, CSP, rate limits | `security-headers-rate-limits.md` |
| File uploads; parsing XML, archives, CSV or spreadsheets | `security-uploads-parsing.md` |
| React pages that render user content, redirect, or handle tokens or `VITE_*` | `security-react.md` |
| Prompts, model calls, tools, agents, memory, retrieval | `security-llm-agentic.md` |
| Adding or upgrading a dependency | `security-supply-chain.md` |
| CI/CD, pipeline secrets, container images, App Service, edge | `security-cicd-and-deploy.md` |
| Threat models, ASVS, security tests, scanners | `security-threat-model-and-tests.md` |
| Post-quantum readiness, TLS versions, crypto-agility | `security-post-quantum.md` |
| Honeypots and decoys (optional) | `security-honeypots.md` |

A bare §N means the file it's written in.

### Offensive security (cyber branch only, never merged to `main`)

Only for an **authorized** penetration test of an in-scope **local or staging** target: load
`pentest-kali/SKILL.md` and pass its authorization gate first. The Environment Restrictions still bind
every command. Findings use the OWASP IDs in `reviewing.md` §3; fixes come from the `security-*.md` files.
