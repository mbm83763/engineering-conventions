# Security: Software Supply Chain (A03)

Load when adding, upgrading or removing a dependency, changing a lockfile, or reviewing one. The
pipeline and image side is in `security-cicd-and-deploy.md`.

## A03 Software Supply Chain Failures

- **Lockfiles are committed** and CI installs from them, frozen:

| Stack | Lockfile | Frozen install | Audit |
|---|---|---|---|
| Python (uv) | `uv.lock` | `uv sync --frozen` | `pip-audit` (or `uv run pip-audit`) |
| Python (pip) | hashed `requirements.txt` | `pip install --require-hashes --only-binary :all: -r requirements.txt` | `pip-audit -r requirements.txt` |
| Node | `package-lock.json` / `pnpm-lock.yaml` | `npm ci` / `pnpm install --frozen-lockfile` | `npm audit --omit=dev` / `pnpm audit --prod` |
| .NET (incl. WPF) | `packages.lock.json` (`RestorePackagesWithLockFile`); for WPF also `.config/dotnet-tools.json` pinning `vpk` (`desktop-wpf-security-release.md` §9) | `dotnet restore --locked-mode`, `dotnet tool restore` | `dotnet list package --vulnerable --include-transitive` |
| Go | `go.sum` (+ `GOFLAGS=-mod=readonly` in CI) | `go mod download && go mod verify` | `govulncheck ./...` (reports only vulnerable code that's actually reachable) |
| Android (Gradle) | `gradle/verification-metadata.xml` (dependency verification) + version catalog + wrapper checksum (`distributionSha256Sum`) | `./gradlew --dependency-verification strict build` | OWASP `dependency-check` Gradle plugin, or the platform's dependency scanning (Dependabot / Renovate) |
| Flutter (pub) | `pubspec.lock` + `ios/Podfile.lock` (+ the Gradle row above for `android/`) | `flutter pub get --enforce-lockfile` | OSV-Scanner over `pubspec.lock`, or the platform's dependency scanning (Dependabot `pub` ecosystem); check the licence of every new package |
| Solidity (Foundry) | `lib/` git submodules pinned to release tags (the commit is recorded in the repo) + `remappings.txt` | `git submodule update --init --recursive` (never `forge update` in CI) | GitHub security advisories for each dependency (OpenZeppelin publishes them); Slither's dependency checks; an audit for anything new that holds value (`contracts-solidity.md` §2, §6) |
| ESP-IDF | `dependencies.lock` (component manager) + a pinned IDF version | `idf.py reconfigure` with the lockfile committed (fails on drift) | Espressif security advisories for the pinned IDF; the `esp-idf-sbom` tool (generate an SPDX SBOM for the project, then run its vulnerability `check` against it) |

- A new dependency is a decision, not a reflex. Prefer the stdlib or a package already present. Check that it's maintained and is the real name (typosquats such as `requets` or `python-dateutils`). Check its install scripts (`postinstall`) for Node.
- **Python installs use wheels only.** Installing a source distribution runs its build backend or `setup.py`. With uv, set `no-build = true` under `[tool.uv]` in `pyproject.toml`; with pip, pass `--only-binary :all:`, in Dockerfiles too. For a package that has no wheel, allow that one by name with a comment saying why: `no-binary-package = ["<name>"]` (uv) or `--no-binary <name>` (pip). The project itself and editable installs still build. This doesn't stop code that runs on import or from a `.pth` file, which a wheel can also carry, so the next rule applies as well.
- **New Python releases wait 7 days**, so a malicious upload has time to be reported and removed. With uv, set `exclude-newer = "7 days"` under `[tool.uv]`. Keep it in the project, not only in a user-level `uv.toml`: uv records it in `uv.lock`, and `uv sync --locked` fails wherever the setting differs. For an urgent security fix, exempt that one package with `exclude-newer-package = { <name> = false }` and a comment, and remove it once the release is 7 days old. With pip, pass `--uploaded-prior-to P7D` when choosing versions; older pip (26.0, for example) accepts only a date there.
- Pin base images and CI actions to a version or digest (`actions/checkout@<sha>`), never `latest`/`main`.
- Running the audit commands locally is part of reviewing any change that touches a manifest or lockfile.

**Flags:**
- A dependency added or bumped without the lockfile changing in the same commit
- Ranges loosened in a manifest (`*`, `latest`, `>=` with no upper bound)
- A known high/critical advisory left unaddressed without a comment
- CI using `npm install` / unfrozen sync instead of the frozen install
- Python: a uv project without `no-build` and `exclude-newer` in `[tool.uv]`; `pip install` in a Dockerfile or CI without `--only-binary :all:`; a wheel or release-age exception with no comment
- Go: a `replace` directive pointing at a local path or fork with no comment; `go.sum` entries deleted to "fix" a build
- Gradle: dependency verification off, or a repository added (`maven { url ... }`) without content filtering
- Solidity: a dependency on a branch or `master`; `forge update` run in CI; library code copied into `src/`
- pub: `pubspec.lock` not committed for an app; `dependency_overrides` with no comment; a git dependency without a `ref:` pinned to a commit
