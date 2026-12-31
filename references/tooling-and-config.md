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
8. [Go](#8-go)
9. [Kotlin (Android)](#9-kotlin-android)
10. [ESP-IDF (firmware)](#10-esp-idf-firmware)
11. [Flutter (Dart)](#11-flutter-dart)
12. [WPF (.NET desktop)](#12-wpf-net-desktop)
13. [Solidity (Foundry)](#13-solidity-foundry)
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
| Go | `task check` (or `make check`): `test -z "$(gofmt -l .)" && go vet ./... && golangci-lint run && sqlc diff && go test -race ./...` | `Taskfile.yml` / `Makefile` (§8) |
| Android (Gradle) | `./gradlew check assembleDebug` | Gradle tasks (§9) |
| Flutter | `task check`: `dart format --output=none --set-exit-if-changed . && flutter analyze --fatal-infos && flutter test` (generated-code drift is checked in CI, §11) | `Taskfile.yml` (§11) |
| WPF (.NET desktop) | Same as .NET: `dotnet build -warnaserror && dotnet test && dotnet format --verify-no-changes`; the FlaUI project is excluded from `check` and run separately when a desktop session is available (§12) | `Taskfile.yml` / a script in `build/` |
| Solidity (Foundry) | `task check`: `forge fmt --check && forge build && forge test && slither . && forge snapshot --check` (fork tests run in CI where an RPC URL is configured, §13) | `Taskfile.yml` (§13) |
| ESP-IDF | `idf.py build` for the firmware, plus the host-target test app build + run | `Taskfile.yml` / a script in `tools/` (§10) |
| **Monorepo** (several of the above) | `task check` at the root runs each package's own check, in dependency order, and fails if any fails | Root `Taskfile.yml` ([go-task](https://taskfile.dev) — one cross-platform tool, works on Windows without `make`) |

A check never modifies files. Fixing (`ruff format`, `eslint --fix`,
`dotnet format`, `gofmt -w`, `ktlintFormat`, `dart format .`) is a separate `fix`/`format` command.

`check` stays under 5 minutes. Slower kinds of tests get their own commands
next to it (`test:smoke`, `test:contract`, `test:e2e`, `test:fuzz`,
`test:perf`, `test:mutation`) and run at the stages in `testing.md` §2.

In a monorepo, each package (`backend/`, `web/`, `mobile/`, `firmware/`…)
keeps its own stack's tooling and config exactly as if it were its own repo;
the root holds only the `Taskfile.yml` that fans out, the shared
`.editorconfig`, the `.gitignore`, the CI workflow (path-filtered per package),
and the version file (`git-and-release.md` §6).

```yaml
# Taskfile.yml (root)
version: '3'
includes:
  backend: { taskfile: ./backend, dir: ./backend }
  web:     { taskfile: ./web,     dir: ./web }
  mobile:  { taskfile: ./mobile,  dir: ./mobile }
tasks:
  check:
    cmds: [task: backend:check, task: web:check, task: mobile:check]
```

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
| Style | `.editorconfig` holds naming and style rules (including the CA1727 suppression for snake_case log placeholders, `backend-aspnet.md` §3); `dotnet format --verify-no-changes` in `check` |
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
| Go | One `Config` struct in `internal/core/config`, parsed **once** in `main.go` with `caarlos0/env` (`env:"DATABASE_PATH,required"`, `envDefault:`), then validated; passed down by constructor, never read from a package global. Secrets are a `Secret` string type whose `String()`/`LogValue()` return `***` |
| Android | Per-build-type `buildConfigField`s in `build.gradle.kts` (`API_BASE_URL` per `debug`/`release`), read through one `AppConfig` injected by Hilt. **Nothing in an APK is secret** — it can be unpacked; secrets the app needs come from the backend after login |
| Flutter | `--dart-define-from-file=config/<env>.json` (non-secret values only), read once with `String.fromEnvironment` into an `AppConfig` provider (`mobile-flutter.md` §8). Same rule as Android: nothing in the app binary is secret |
| WPF (.NET desktop) | `appsettings.json` copied to the output folder, bound to options with `.ValidateDataAnnotations().ValidateOnStart()` as in .NET (`desktop-wpf.md` §9). It ships to every user's machine, so **nothing in it is secret**; user preferences live in a separate per-user file under `%LOCALAPPDATA%` |
| Solidity (Foundry) | Per-chain addresses and parameters in committed `script/config/<chainId>.json`, read by deploy scripts (`contracts-solidity.md` §7). `.env` holds only RPC URLs and explorer API keys for the user's own runs — **never a private key**. The dApp reads chain ids, RPC URLs and contract addresses through `lib/env.ts` and `deployments/<chainId>.json`; none of them is secret |
| ESP-IDF | Build-time options in `Kconfig.projbuild` + committed `sdkconfig.defaults` (`sdkconfig` itself is generated and gitignored). Per-device values and secrets (keys, IDs) are written to **NVS at provisioning**, never compiled in (`firmware-esp-idf.md` §6) |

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

## 8. Go

| Concern | Convention |
|---|---|
| Version | `go` and `toolchain` directives in `go.mod`, matched in CI and the container base image |
| Dependencies | `go.mod` + `go.sum` committed; `go mod tidy` leaves no diff (checked in CI); `go mod verify` and `govulncheck ./...` in the security pass (`security-web-api.md` A03) |
| Format | `gofmt` (or `gofumpt` if the project already uses it — one, not both); `check` fails when `gofmt -l .` prints anything |
| Lint | **golangci-lint** v2 with `.golangci.yml` at the module root: `errcheck`, `govet` (incl. `slog`), `staticcheck`, `gosec`, `revive`, `errorlint`, `bodyclose`, `sqlclosecheck`, `contextcheck`, `noctx` |
| Tests | stdlib `testing`, table-driven; `go test -race ./...` in `check`; `httptest` for integration through the gateway; no assertion framework required (`testify` only if the project already uses it) |
| Generated code | `sqlc generate` output committed; `sqlc diff` in `check`. Tool versions pinned with a `tool` directive in `go.mod` (Go 1.24+), run as `go tool sqlc` / `go tool goose` |

```yaml
# .golangci.yml
version: "2"
linters:
  enable: [errcheck, govet, staticcheck, gosec, revive, errorlint, bodyclose, sqlclosecheck, contextcheck, noctx]
```

## 9. Kotlin (Android)

| Concern | Convention |
|---|---|
| Versions | JDK pinned via the Gradle toolchain (`kotlin { jvmToolchain(21) }`); AGP, Kotlin and every library version in **`gradle/libs.versions.toml`** (version catalog) — no version strings in module build files |
| Build scripts | Kotlin DSL (`*.gradle.kts`) only; shared config in convention plugins (`build-logic/`) once there's more than one module |
| Lint + format | **ktlint** (formatting, via the ktlint Gradle plugin) + **detekt** (code smells) + **Android Lint** with `warningsAsErrors = true` and a committed `lint-baseline.xml` only for pre-existing issues |
| Dependencies | Gradle **dependency verification** (`gradle/verification-metadata.xml`) and the Gradle wrapper checksum committed (`security-web-api.md` A03) |
| Tests | JUnit 5 + MockK + Turbine (Flows) + `kotlinx-coroutines-test` for unit tests; Compose UI tests (`createComposeRule`) and instrumented tests under `connectedCheck` (`mobile-android.md` §9) |
| Release | R8 (`isMinifyEnabled = true`, `isShrinkResources = true`) on `release`; signing config read from env/CI secrets, never from a committed `keystore.properties` |

## 10. ESP-IDF (firmware)

| Concern | Convention |
|---|---|
| Version | ESP-IDF version pinned (e.g. `v5.4.x`) in the README and the CI image (`espressif/idf:v5.4.1`); `idf_component.yml` pins every managed component, and **`dependencies.lock` is committed** |
| Config | `sdkconfig.defaults` (+ `sdkconfig.defaults.<target>`) committed; the generated `sdkconfig` and `build/` gitignored |
| Warnings | Project components compile with `-Wall -Wextra -Werror` (`target_compile_options(${COMPONENT_LIB} PRIVATE ...)`); upstream components are left alone |
| Format + static analysis | `clang-format` with a committed `.clang-format`; `idf.py clang-check` (clang-tidy) in the security pass |
| Tests | Unity tests in each component's `test/` folder, built into a `test_app/`; logic that doesn't touch hardware runs on the **`linux` host target** in `check`. On-target tests (`pytest-embedded`) need a board — report them as unverified when none is attached (`firmware-esp-idf.md` §10) |

## 11. Flutter (Dart)

| Concern | Convention |
|---|---|
| Versions | Flutter SDK pinned with **FVM** (`.fvmrc` committed; run as `fvm flutter ...`) and matched in CI; `environment: sdk:` and `flutter:` constraints in `pubspec.yaml` |
| Dependencies | `pubspec.lock` committed (always, for an app) and `ios/Podfile.lock` committed; CI installs with `flutter pub get --enforce-lockfile` (`security-web-api.md` A03). `dependency_overrides` only with a comment saying why and when it goes. The `android/` host keeps Gradle dependency verification (§9) |
| Lint | `analysis_options.yaml` includes `package:flutter_lints/flutter.yaml` plus the strict language modes (`strict-casts`, `strict-inference`, `strict-raw-types`) and extra rules (`avoid_print`, `unawaited_futures`, `prefer_final_locals`); generated files excluded from analysis; `flutter analyze --fatal-infos` in `check` |
| Format | `dart format` with the default style — no custom page width unless the project already has one |
| Code generation | `build_runner` (riverpod_generator, freezed, json_serializable, retrofit_generator, go_router_builder, drift_dev, flutter_gen_runner), plus `flutter gen-l10n` and `pigeon`, all run by one `generate` task. Generated files are **committed**; CI runs `task generate` on a clean checkout and fails on `git diff --exit-code` — the `check` itself never regenerates (`mobile-flutter.md` §9) |
| Tests | `flutter_test` + `mocktail` (no mockito codegen); drift's generated migration tests; `integration_test` on a device or emulator (`mobile-flutter.md` §10) |
| Release | `--obfuscate --split-debug-info` with symbols kept as CI artifacts; Android signing per §9, from env/CI secrets; iOS signing from CI, nothing in the repo |

```yaml
# analysis_options.yaml
include: package:flutter_lints/flutter.yaml
analyzer:
  language:
    strict-casts: true
    strict-inference: true
    strict-raw-types: true
  exclude: ["**/*.g.dart", "**/*.freezed.dart", "lib/gen/**", "lib/l10n/app_localizations*.dart"]
linter:
  rules: [avoid_print, unawaited_futures, prefer_final_locals]
```

```yaml
# Taskfile.yml (Flutter package)
version: '3'
tasks:
  generate:
    cmds:
      - dart run build_runner build --delete-conflicting-outputs
      - flutter gen-l10n
      - for f in pigeons/*.dart; do dart run pigeon --input "$f"; done
  check:
    cmds:
      - dart format --output=none --set-exit-if-changed .
      - flutter analyze --fatal-infos
      - flutter test
```

## 12. WPF (.NET desktop)

Everything in §4 applies (`global.json`, `Directory.Build.props`, Central
Package Management, lockfiles, `.editorconfig`, xUnit). The desktop additions:

| Concern | Convention |
|---|---|
| Target | `net10.0-windows` with `<UseWPF>true</UseWPF>` and `<OutputType>WinExe</OutputType>`; test projects that touch only ViewModels and services target `net10.0-windows` too but never start WPF. Builds need Windows |
| Entry point | App.xaml built as a `Page`, a custom `Main` with `VelopackApp.Build().Run()` first, `<StartupObject>` set (`desktop-wpf.md` §2, §9) |
| Manifest | `app.manifest` committed: PerMonitorV2 DPI awareness, `asInvoker`, the Windows 10/11 `supportedOS` entry |
| Analyzers | The CommunityToolkit.Mvvm analyzers that ship with the package stay on (MVVMTK diagnostics are errors under `TreatWarningsAsErrors`); no `LangVersion=preview` |
| Tools | `vpk` as a **local** dotnet tool in `.config/dotnet-tools.json`, at the same version as the `Velopack` package; restored with `dotnet tool restore` |
| Tests | xUnit in `tests/<App>.Tests` (in `check`); FlaUI in `tests/<App>.UiTests`, **not** in `check`, because it needs an interactive desktop (`desktop-wpf.md` §11) |
| Release | `dotnet publish -c Release --self-contained -r win-x64`, then `vpk pack` with signing options from CI secrets; nothing to sign with in the repo |

```xml
<!-- Directory.Build.props (WPF repo) — on top of the §4 settings -->
<Project>
  <PropertyGroup>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
    <AnalysisLevel>latest-recommended</AnalysisLevel>
    <Version>$([System.IO.File]::ReadAllText('$(MSBuildThisFileDirectory)VERSION').Trim())</Version>
  </PropertyGroup>
</Project>
```

```yaml
# Taskfile.yml (WPF app)
version: '3'
tasks:
  check:
    cmds:
      - dotnet build -warnaserror
      - dotnet test tests/{{.APP}}.Tests
      - dotnet format --verify-no-changes
  ui-test:
    cmds:
      - dotnet test tests/{{.APP}}.UiTests
```

## 13. Solidity (Foundry)

| Concern | Convention |
|---|---|
| Versions | Foundry pinned in CI (`foundry-rs/foundry-toolchain` with a version, not `nightly`) and the version recorded in the README; `solc_version` and `evm_version` pinned in `foundry.toml` (`contracts-solidity.md` §2) |
| Dependencies | `forge install <org>/<repo>@<release tag>` into `lib/` (git submodules at a fixed commit), `remappings.txt` committed; no `npm` packages for contract code. Updating a dependency is its own reviewed commit |
| Format + lint | `forge fmt` (default style; `forge fmt --check` in `check`), and `forge lint`, which runs on every `forge build`. Lint findings are fixed or suppressed inline with a reason |
| Static analysis | **Slither** (pinned version, via `uv tool` or `pipx`) with a committed `slither.config.json` and a triaged `slither.db.json`; untriaged high/medium findings fail `check` |
| Tests | `forge test` (unit, fuzz, invariant) in `check`; fork tests in `test/fork/` need `MAINNET_RPC_URL` (or the chain's) and run in CI; locally they're skipped with a message when it's unset, never silently passed |
| Gas | `.gas-snapshot` committed; `forge snapshot --check` in `check` |
| ABIs for apps | `@wagmi/cli` with the Foundry plugin generates the dApp's typed ABIs from `out/` (`contracts-solidity.md` §9); regenerated by a `generate` task and checked for drift in CI, like other generated code |

```yaml
# Taskfile.yml (contracts package)
version: '3'
tasks:
  check:
    cmds:
      - forge fmt --check
      - forge build
      - forge test
      - slither .
      - forge snapshot --check
  node:
    desc: Local chain for development (the only chain the agent may transact on)
    cmds:
      - anvil
```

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
- Go: `gofmt` drift, `go mod tidy` drift, no `-race` in tests, or generated sqlc code out of date
- Android: library versions outside the version catalog, Android Lint warnings not treated as errors, a committed keystore or signing password, R8 off in `release`
- Flutter: an unpinned SDK (no `.fvmrc`), `pubspec.lock` not committed, generated files missing or out of date, `analyze` infos not treated as fatal, a `dependency_overrides` entry with no comment
- WPF: a secret in `appsettings.json`; `vpk` not pinned as a local tool or at a different version from the `Velopack` package; `LangVersion=preview`; FlaUI tests inside `check`; App.xaml still the `ApplicationDefinition` with Velopack in `OnStartup`
- Solidity: Foundry `nightly` in CI; a dependency on a branch instead of a release tag; `forge fmt --check` or Slither missing from `check`; a private key in `.env`; fork tests that pass silently when no RPC URL is set
- ESP-IDF: a committed `sdkconfig`, an uncommitted `dependencies.lock`, an unpinned IDF version, or `-Werror` off for project components
- Monorepo: no root `check` that runs every package's check, or root-level tool config that overrides a package's own
