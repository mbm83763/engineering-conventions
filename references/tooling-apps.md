# Tooling: Android, ESP-IDF, Flutter, WPF & Solidity

Load only the section for the project's stack. The rules every stack shares (the `check` command,
settings, feature flags) are in `tooling-and-config.md`.

## Table of contents
- [9. Kotlin (Android)](#9-kotlin-android)
- [10. ESP-IDF (firmware)](#10-esp-idf-firmware)
- [11. Flutter (Dart)](#11-flutter-dart)
- [12. WPF (.NET desktop)](#12-wpf-net-desktop)
- [13. Solidity (Foundry)](#13-solidity-foundry)
- [Flags](#flags)

---

## 9. Kotlin (Android)

| Concern | Convention |
|---|---|
| Versions | JDK pinned via the Gradle toolchain (`kotlin { jvmToolchain(21) }`); AGP, Kotlin and every library version in **`gradle/libs.versions.toml`** (version catalog) — no version strings in module build files |
| Build scripts | Kotlin DSL (`*.gradle.kts`) only; shared config in convention plugins (`build-logic/`) once there's more than one module |
| Lint + format | **ktlint** (formatting, via the ktlint Gradle plugin) + **detekt** (code smells) + **Android Lint** with `warningsAsErrors = true` and a committed `lint-baseline.xml` only for pre-existing issues |
| Dependencies | Gradle **dependency verification** (`gradle/verification-metadata.xml`) and the Gradle wrapper checksum committed (`security-supply-chain.md` A03) |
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
| Dependencies | `pubspec.lock` committed (always, for an app) and `ios/Podfile.lock` committed; CI installs with `flutter pub get --enforce-lockfile` (`security-supply-chain.md` A03). `dependency_overrides` only with a comment saying why and when it goes. The `android/` host keeps Gradle dependency verification (§9) |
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

Everything in `tooling-and-config.md` §4 applies (`global.json`, `Directory.Build.props`, Central
Package Management, lockfiles, `.editorconfig`, xUnit). The desktop additions:

| Concern | Convention |
|---|---|
| Target | `net10.0-windows` with `<UseWPF>true</UseWPF>` and `<OutputType>WinExe</OutputType>`; test projects that touch only ViewModels and services target `net10.0-windows` too but never start WPF. Builds need Windows |
| Entry point | App.xaml built as a `Page`, a custom `Main` with `VelopackApp.Build().Run()` first, `<StartupObject>` set (`desktop-wpf.md` §2, `desktop-wpf-security-release.md` §9) |
| Manifest | `app.manifest` committed: PerMonitorV2 DPI awareness, `asInvoker`, the Windows 10/11 `supportedOS` entry |
| Analyzers | The CommunityToolkit.Mvvm analyzers that ship with the package stay on (MVVMTK diagnostics are errors under `TreatWarningsAsErrors`); no `LangVersion=preview` |
| Tools | `vpk` as a **local** dotnet tool in `.config/dotnet-tools.json`, at the same version as the `Velopack` package; restored with `dotnet tool restore` |
| Tests | xUnit in `tests/<App>.Tests` (in `check`); FlaUI in `tests/<App>.UiTests`, **not** in `check`, because it needs an interactive desktop (`desktop-wpf.md` §11) |
| Release | `dotnet publish -c Release --self-contained -r win-x64`, then `vpk pack` with signing options from CI secrets; nothing to sign with in the repo |

```xml
<!-- Directory.Build.props (WPF repo) — on top of the tooling-and-config.md §4 settings -->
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
| ABIs for apps | `@wagmi/cli` with the Foundry plugin generates the dApp's typed ABIs from `out/` (`contracts-dapp.md` §9); regenerated by a `generate` task and checked for drift in CI, like other generated code |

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

## Flags

- Android: library versions outside the version catalog, Android Lint warnings not treated as errors, a committed keystore or signing password, R8 off in `release`
- Flutter: an unpinned SDK (no `.fvmrc`), `pubspec.lock` not committed, generated files missing or out of date, `analyze` infos not treated as fatal, a `dependency_overrides` entry with no comment
- WPF: a secret in `appsettings.json`; `vpk` not pinned as a local tool or at a different version from the `Velopack` package; `LangVersion=preview`; FlaUI tests inside `check`; App.xaml still the `ApplicationDefinition` with Velopack in `OnStartup`
- Solidity: Foundry `nightly` in CI; a dependency on a branch instead of a release tag; `forge fmt --check` or Slither missing from `check`; a private key in `.env`; fork tests that pass silently when no RPC URL is set
- ESP-IDF: a committed `sdkconfig`, an uncommitted `dependencies.lock`, an unpinned IDF version, or `-Werror` off for project components
