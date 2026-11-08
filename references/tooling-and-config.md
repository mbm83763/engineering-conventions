# Tooling & Config

Project tooling per stack (linters, formatters, type checkers, test runners)
and how settings, env files and feature flags are handled. The commands here
are the ones the Verification Before Done rule in `SKILL.md` runs.

## Table of contents
1. [One check command](#1-one-check-command)
2. [Python](#2-python)
3. [TypeScript (Hono and React)](#3-typescript-hono-and-react)
4. [.NET](#4-net)
5. [Editor and hooks](#5-editor-and-hooks)
6. [Config and settings](#6-config-and-settings)
7. [Feature flags and kill switches](#7-feature-flags-and-kill-switches)
- [Flags](#flags)

---

## 1. One check command

Every project defines **one command that runs every check** — lint, format
check, type check, tests — in the order a CI would. Verification Before Done
runs this first, and the README names it.

| Stack | Command | Defined in |
|---|---|---|
| Python | `make check` (or `uv run task check`, or a `check` task in `.vscode/tasks.json`) | `Makefile` / `pyproject.toml` |
| Node (Hono, React) | `npm run check` (or `pnpm check`) | `package.json` `scripts` |
| .NET | `dotnet build -warnaserror && dotnet test && dotnet format --verify-no-changes` | `Makefile` / a script in `build/` |

A check never modifies files. Fixing (`ruff format`, `eslint --fix`,
`dotnet format`) is a separate `fix`/`format` command.

## 2. Python

| Concern | Convention |
|---|---|
| Version | Pinned in `.python-version` and matched in the runtime (Function App setting, container base image) |
| Dependencies | **New projects: `uv`** with `uv.lock`. Existing projects on pinned `requirements*.txt` stay on them, with exact `==` pins and a comment on any pin that differs from a sibling service. Lockfile rules: `security-web-api.md` A03 |
| Config | All tool config in `pyproject.toml` — no `setup.cfg`, `.flake8`, `mypy.ini`, or `pytest.ini` |
| Lint + format | **ruff** for both (`ruff check`, `ruff format`) — no black/isort/flake8 alongside it |
| Types | **mypy** with `strict = true` and the pydantic plugin. New code is fully typed; existing untyped modules get per-module overrides that shrink over time |
| Tests | pytest. Async tests use `pytest-asyncio` with `asyncio_mode = "auto"`, or the anyio plugin if the project already uses it — one, not both |

```toml
[tool.ruff]
target-version = "py312"
line-length = 100

[tool.ruff.lint]
select = ["E", "F", "W", "I", "B", "UP", "SIM", "ASYNC", "S", "PTH", "RUF"]
ignore = ["S101"]                       # assert is fine in tests
[tool.ruff.lint.per-file-ignores]
"tests/**" = ["S"]

[tool.mypy]
strict = true
plugins = ["pydantic.mypy"]

[tool.pytest.ini_options]
testpaths = ["tests"]
pythonpath = ["."]
asyncio_mode = "auto"
```

## 3. TypeScript (Hono and React)

| Concern | Convention |
|---|---|
| Node version | Pinned in `.nvmrc` and `engines` in `package.json` |
| Package manager | Whichever lockfile the project has (`package-lock.json` → npm, `pnpm-lock.yaml` → pnpm). Never mix two |
| TypeScript | `strict: true`, `noUncheckedIndexedAccess: true`, `verbatimModuleSyntax: true`, `noEmit` for the type-check script |
| Lint | ESLint **flat config** (`eslint.config.js`) with `typescript-eslint` `strictTypeChecked`. React adds `eslint-plugin-react-hooks` and `eslint-plugin-jsx-a11y` (`frontend-ux.md` §27); both add `eslint-plugin-security` (`security-threat-model-and-tests.md` §5) |
| Format | **Prettier**, with ESLint's formatting rules turned off (`eslint-config-prettier`). One `.prettierrc` at the root |
| Tests | Vitest (`vitest run` in `check`); Playwright for the frontend's critical flows |
| Path aliases | `@/` → `src/`, defined once in `tsconfig.json` and mirrored in `vite.config.ts` |

```json
// package.json
"scripts": {
  "check": "tsc --noEmit && eslint . && prettier --check . && vitest run",
  "fix": "eslint . --fix && prettier --write ."
}
```

## 4. .NET

| Concern | Convention |
|---|---|
| SDK | Pinned in `global.json` |
| Shared build settings | `Directory.Build.props` at the root: `<Nullable>enable</Nullable>`, `<ImplicitUsings>enable</ImplicitUsings>`, `<TreatWarningsAsErrors>true</TreatWarningsAsErrors>`, `<AnalysisLevel>latest-recommended</AnalysisLevel>`. The security pass raises it to `<AnalysisMode>All</AnalysisMode>` (`security-threat-model-and-tests.md` §5) |
| Package versions | Central Package Management: `Directory.Packages.props` with `<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>`; lockfiles on (`RestorePackagesWithLockFile`, A03) |
| Style | `.editorconfig` holds naming and style rules (including the CA1727 suppression for snake_case log placeholders, `backend-logging.md` §7); `dotnet format --verify-no-changes` in `check` |
| Tests | xUnit, `WebApplicationFactory<Program>` for integration tests (`security-threat-model-and-tests.md` §4) |

## 5. Editor and hooks

- **`.editorconfig`** at every repo root: UTF-8, LF line endings, final newline, trimmed trailing whitespace, indent per language.
- **VS Code:** `.vscode/extensions.json` recommends the stack's linter, formatter and test extensions. `.vscode/settings.json` sets format-on-save with the project's formatter and points the interpreter at the venv. `.vscode/launch.json` and `tasks.json` hold debug and check tasks. Nothing personal (themes, fonts) is committed.
- **Pre-commit hooks** (the `pre-commit` framework, or `husky` + `lint-staged` in Node) run the fast checks on staged files plus `gitleaks` (`security-topics.md` §8). Hooks never replace the `check` command.

## 6. Config and settings

**One typed settings object per app**, in `app/core/config.*` (a Singleton):
validated at startup, failing fast with the *name* of a missing or invalid
setting, never its value (`security-topics.md` §8).

| Stack | How |
|---|---|
| Python | `pydantic-settings` `BaseSettings`, `SecretStr` for secrets, exposed through a cached `get_settings()`. Field names map to `UPPER_SNAKE` env vars |
| Hono / Node | A Zod schema parses `process.env` **once** in `config.ts`; the app imports the parsed object. Cloudflare Workers: parse the `env` bindings once per isolate, the same schema |
| .NET | `IOptions<T>` bound from configuration, with `.ValidateDataAnnotations().ValidateOnStart()` |
| React (Vite) | `lib/env.ts` parses `import.meta.env` with Zod. Only `VITE_*` variables reach the browser, and none of them are secret (`security-topics.md` §9) |

**Rules**
- **Env var names** are `UPPER_SNAKE`, grouped by prefix per integration (`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`).
- **One environment setting** (`ENVIRONMENT`) with a closed set of values (`local`, `dev`, `uat`, `prod`), exposed as helpers (`settings.is_prod`, `settings.is_local`). No string comparisons at call sites.
- **Secure defaults** (`security-web-api.md` A02). A missing setting either fails startup or falls back to the safe value, never the permissive one.
- **Only real knobs become settings.** Something that never differs between environments is a constant (Scope rule).
- **Every setting is documented** in the README's configuration table: name, purpose, default, and whether it's required or secret. Adding or renaming one updates that table (Post-Implementation Documentation).

**Files**

| File | Committed? | Holds |
|---|---|---|
| `.env.example` / `local.settings.example.json` / `appsettings.json` | Yes | Every key, with safe defaults or empty values. **No secrets** |
| `.env` / `local.settings.json` / user-secrets | **No** — gitignored, checked before writing (Environment Restrictions) | Local values |
| `appsettings.Development.json` | Yes, if it holds no secrets | Local overrides for .NET |
| Deployed settings | Never in the repo | App Settings, Key Vault references, workload identity |

## 7. Feature flags and kill switches

- **Feature flags** are settings named `FEATURE_<NAME>`, **default off**, read through the settings object.
- **Kill switches** are settings named `<THING>_ENABLED`, **default on**. Every write-capable LLM tool, sub-agent, and risky integration has one, and turning it off falls back to a handoff or a safe error (`security-llm-agentic.md` ASI10).
- **Checked at the edge of the behaviour** — in `manager`/`service` or the route — never deep in a repository or adapter.
- **Tests cover both states** of each flag.
- **Temporary flags are removed** once the rollout is finished, with a changelog note. A flag that has been on everywhere for a release is dead code.
- No external flag service unless the project already has one. Config-driven flags are enough until runtime targeting is actually needed.

---

## Flags

- No single `check` command, or one that modifies files
- Tool config split across `setup.cfg`/`.flake8`/`mypy.ini`/`.eslintrc*` instead of `pyproject.toml` / `eslint.config.js`
- Two formatters or two lockfiles for one language
- `strict` off in `tsconfig.json`, `Nullable` off, or warnings not treated as errors in new .NET projects
- `# type: ignore`, `// @ts-ignore`, `eslint-disable`, or `#pragma warning disable` with no reason on the same line
- Settings read from `os.environ`/`process.env`/`IConfiguration["..."]` outside the settings module
- A required setting with no startup validation, or a permissive default
- Environment checks by string comparison at call sites
- A new or renamed setting missing from `.env.example` and the README config table
- A secret in a committed settings file, or a `VITE_*` variable holding one
- A feature flag defaulting on, a kill switch defaulting off, or a flag checked inside a repository
- A rolled-out flag still in the code a release later
