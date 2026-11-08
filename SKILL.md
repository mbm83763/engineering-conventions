---
name: engineering-conventions
description: House engineering conventions for FastAPI, Hono, EF Core and Azure Functions backends and Vite + React + TypeScript frontends — architecture, API design, database, logging, config and tooling, UX laws, accessibility, performance, OWASP security (web, API, LLM, agentic), debugging, proof before done, and git/release (SEMVER, changelog, patch notes, commits, PRs). Use it whenever writing, reviewing, scaffolding, debugging, or discussing code in these stacks — features, endpoints, pages, components, forms, tables, queries, prompts, tools, auth, secrets — and whenever committing, opening a PR, bumping a version, or finishing an implementation, and before running anything that touches a database, cloud resource, or secret. Trigger even on short asks like "add an endpoint", "add a page", "fix this bug", "bump the version", or "done" after an implementation, and infer the stack from context.
---

# Engineering Conventions

This skill encodes one person's standing house rules for how backend and
frontend code gets built, how work is verified and released, and how the
local dev environment is used. Apply it any time the current task touches
these areas — don't wait to be reminded.

## Stack coverage

| Layer | Stack |
|---|---|
| Backend | Python (FastAPI, or Azure Functions), TypeScript (Hono), .NET (ASP.NET Core + EF Core) |
| Frontend | Vite + React + TypeScript, Tailwind CSS v4, shadcn/ui, TanStack Query/Table, Axios, React Router v7 (data mode), React Hook Form + Zod 4, Zustand, Motion, dnd-kit, Sonner |

## How to use this skill

1. **Always apply, no lookup needed:** [Environment Restrictions](#environment-restrictions-always-apply), [Scope](#scope-always-apply), [Versioning & Documentation Policy](#versioning--documentation-policy-always-apply), [Verification Before Done](#verification-before-done-always-apply), and [Post-Implementation Documentation](#post-implementation-documentation-always-apply) below. They're stated here, not in a reference file, because they must never be skipped.
2. **Load the relevant reference file** before scaffolding or reviewing code in a given area — the reference files are the source of truth, not memory:
   - **Backend**
     - Routes, services, repositories, migrations, API design → `references/backend-architecture.md`
     - Python on Azure Functions (trigger functions instead of FastAPI) → `references/backend-function-apps.md`, alongside `backend-architecture.md`
     - Tables, columns, keys, indexes, queries → `references/backend-database.md`
     - Any change that adds a route, service, adapter, job, or log call → `references/backend-logging.md`
   - **Frontend**
     - Folder structure, layering, routing, TanStack Query, forms, Zustand, typing → `references/frontend-data-layer.md`
     - Styling, Tailwind/shadcn tokens, typography, repeated cards, motion, drag-and-drop, tables → `references/frontend-ui-interaction.md`
     - Shell, settings, loading states, destructive actions, testing, error boundaries, naming, responsive scope → `references/frontend-app-shell-and-quality.md`
     - Any page, form, flow, menu, or toolbar, or a UX / accessibility / performance review → `references/frontend-ux.md`, alongside the other frontend file(s)
   - **Any stack**
     - Debugging — a bug report, failing or flaky test, error, wrong result, "it's broken" → `references/debugging.md`, before changing any code
     - Project setup, linters, formatters, type checkers, settings/env vars, feature flags → `references/tooling-and-config.md`
     - Branch names, commit messages, PR descriptions, patch notes, changelog entries → `references/git-and-release.md`
     - Product analytics, event tracking, backend business events, funnels, process mining → the **product-analytics** skill (`~/.claude/skills/product-analytics/`); this skill still governs layering, database, logging and security for that work
     - Security in any layer (auth, access control, input/output, crypto, secrets in code, webhooks, uploads, dependencies, LLM prompts/tools/agents, or any security review) → start at `references/security-owasp.md`, which routes to:
       - Endpoints, queries, auth, adapters, webhooks → `references/security-web-api.md`
       - Prompts, model calls, tools, sub-agents, memory, retrieval → `references/security-llm-agentic.md`
       - Passwords, sessions, uploads, headers/CSP, rate limits, errors, security logging, secrets in code, React/Vite security, untrusted XML/document/CSV parsing (XXE, formula injection) → `references/security-topics.md`
       - CI/CD pipelines, pipeline secrets, container images, Azure App Service config, edge/request smuggling → `references/security-cicd-and-deploy.md`
       - Threat model before building, ASVS depth, security tests, scanners → `references/security-threat-model-and-tests.md`
3. If a task spans layers (e.g. "add an order endpoint and the page for it"), load the backend and the frontend files.
4. **Reviewing existing code** — any review, not only one labelled "security": load `references/security-owasp.md` **in addition to** the layer file(s), plus the security detail file(s) it routes to. Use each file's **Flags** lists as checklists, then the consolidated checklist in `security-owasp.md` §3. Tag security findings with their OWASP ID (e.g. `A01 / API1`).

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
| Own numbering (§1 upward, per file) | `backend-function-apps.md`, `backend-database.md`, `backend-logging.md`, `debugging.md`, `tooling-and-config.md`, `git-and-release.md`, `security-owasp.md`, `security-llm-agentic.md`, `security-topics.md`, `security-cicd-and-deploy.md`, `security-threat-model-and-tests.md` | Always cited with the file name |
| OWASP categories | `security-web-api.md` | A01–A10, API1–API10 |

---

## Environment Restrictions (always apply)

The Environment Restrictions — databases, cloud resources, secrets and
masking, irreversible or outward-facing actions (force-push, publishing,
deploys, live third-party side effects, local data loss), and what to do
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
  - **PATCH** (`0.1.x`) — bug fixes, no API/behavior changes
  - **MINOR** (`0.x.0`) — new backwards-compatible features
  - **MAJOR** (`x.0.0`) — breaking changes
- Never skip the changelog update once the project has passed `0.1.0`.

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
   | Frontend | `tsc --noEmit`, `vitest run`, `eslint`, `vite build`; Playwright for a change to a critical flow |

   For a behaviour change, also exercise it the way a user would — call the endpoint or open the page against **local** services only (Environment Restrictions). For a bug fix, the regression test must have been seen failing before the fix (`references/debugging.md`).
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

## Reference files

**Backend**
- `references/backend-architecture.md` — feature-folder structure, design patterns (Adapter/Strategy/Factory/Observer/Command/Builder/Proxy/State/Chain of Responsibility/Decorator/Template Method/Singleton/Facade), SOLID, stack-specific notes incl. middleware order, transactions & unit of work, the 20 API design conventions, migrations, testing structure (top-level `tests/<feature>/`), cross-feature shared code.
- `references/backend-function-apps.md` — Python on Azure Functions: folder layout, how the FastAPI conventions map onto trigger functions, dependency factories, decorators instead of middleware, function keys vs user identity, `host.json` and runtime, testing without the host, Flags.
- `references/backend-database.md` — naming, keys and public IDs, column types per database and ORM, constraints, query rules (owner scoping, keyset pagination, N+1), least-privilege database identities, SQL Server and PostgreSQL notes, Flags.
- `references/backend-logging.md` — operational logging for all three backends: structured-only rules, event naming, snake_case fields, level policy, what each layer logs, request-context middleware, setup code for Python (incl. Azure Functions), Hono (pino), and ASP.NET Core (`ILogger` + `[LoggerMessage]`), log tests, Flags.

**Frontend**
- `references/frontend-data-layer.md` — folder structure, Route→Container→Presentational layering, React Router v7 data mode, TanStack Query + Axios, Zod 4 + React Hook Form (sections vs wizard), Zustand scope, typing rules.
- `references/frontend-ui-interaction.md` — Tailwind v4 CSS-first tokens + shadcn, typography & contrast, visual direction, repeated cards, Motion presets and timing, dnd-kit, TanStack Table.
- `references/frontend-app-shell-and-quality.md` — app shell & settings, loading-state skeletons, notifications, the destructive-action confirmation pattern, landing page and Microsoft SSO, testing per layer, error boundaries, naming, responsive scope, the cross-cutting review-flags checklist.
- `references/frontend-ux.md` — the 30 Laws of UX as house conventions; accessibility (WCAG 2.2 AA), performance (Core Web Vitals), search/content/onboarding; Flags per section and a coverage map.

**Any stack**
- `references/debugging.md` — reproduce as a failing test, read the evidence, locate by layer boundary, one hypothesis at a time, root-cause fix, regression test seen failing, sibling search; what isn't a fix; stop rules; per-stack tools; flaky/LLM/deployed-only/race bugs; Flags.
- `references/tooling-and-config.md` — the one `check` command, Python (ruff, mypy, pytest), TypeScript (strict tsconfig, ESLint flat config, Prettier, Vitest), .NET (`Directory.Build.props`, analyzers, `dotnet format`), editor and hooks, typed settings per stack, env files, feature flags and kill switches, Flags.
- `references/git-and-release.md` — branch names, commit message format, PR description template, patch note template, changelog entry format, Flags.

**Security**
- `references/security-owasp.md` — security entry point: how to apply, which security file to load, the consolidated review checklist, OWASP ID quick reference, severity scale.
- `references/security-web-api.md` — OWASP Top 10:2025 + API Security Top 10:2023 mapped onto the house backend, with unsafe/safe code per stack and Flags per category.
- `references/security-llm-agentic.md` — OWASP LLM Top 10:2025 + Agentic Top 10:2026, governing principles, and a router → sub-agent → tool reference design showing where each control lives.
- `references/security-topics.md` — password storage, sessions/tokens, file uploads, headers/CSP, rate limiting, error handling, security logging vocabulary, secrets in code, React/Vite frontend security (incl. the Microsoft SSO token-storage exception), and untrusted parsing (XML/XXE, archives, spreadsheet formula injection).
- `references/security-cicd-and-deploy.md` — everything outside the app code: CI/CD pipeline integrity (expression injection, least-privilege job tokens, SHA-pinning, artifact integrity) and pipeline secrets (OIDC with narrow trust, no long-lived creds, log/artifact scanning, ephemeral runners), container image hardening, Azure App Service configuration, and the edge / request-smuggling footprint. Flags per section.
- `references/security-threat-model-and-tests.md` — when/how to threat-model (STRIDE + AI template), ASVS 5.0 chapter mapping, security test templates (pytest, Vitest, xUnit, LLM evals), local-only tooling.

**Evals**
- `evals/` — test cases for routing and behaviour (`claude plugin eval` / skill-creator format) and `evals/trigger-queries.json` for tuning the description. See `evals/README.md`.
