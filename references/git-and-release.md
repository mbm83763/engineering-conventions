# Git & Release

Branch names, commit messages, PR descriptions, patch notes and changelog
entries. The policy (SEMVER, when a patch note is required, where the
version lives) is in `SKILL.md` → Versioning & Documentation Policy; this
file holds the formats and templates.

The agent commits, pushes, or opens a PR **only when the user asks**. These
formats say what those look like when it does.

## Table of contents
1. [Branches](#1-branches)
2. [Commit messages](#2-commit-messages)
3. [Pull requests](#3-pull-requests)
4. [Patch notes](#4-patch-notes)
5. [Changelog entries](#5-changelog-entries)
6. [Monorepos](#6-monorepos)
- [Flags](#flags)

---

## 1. Branches

`<type>/<short-kebab-slug>`, branched from `main`:

| Type | For |
|---|---|
| `feat/` | New behaviour (a MINOR, or MAJOR if breaking) |
| `fix/` | A bug fix (PATCH) |
| `chore/` | Dependencies, tooling, config with no behaviour change (PATCH) |
| `docs/` | Documentation only (no version, no release) |
| `refactor/` | Internal restructuring, no behaviour change (PATCH) |

Examples: `feat/v1-responses-api`, `fix/sqlserver-is-in-use`. Never commit
straight to `main`.

## 2. Commit messages

```
<Summary in the imperative, sentence case> (vX.Y.Z)

<Optional body: why the change was needed and anything a reviewer
can't see from the diff. Wrapped at 72 columns.>
```

- **Summary:** imperative ("Add", "Fix", "Record"), sentence case, no trailing period, at most ~72 characters. It describes the **effect**, not the files touched: "Fix the framework-in-use query on SQL Server", not "Update repository.py".
- **`(vX.Y.Z)`:** on the commit that **completes a release** — the one that bumps the version, adds the patch note and the changelog entry. Work-in-progress commits on a branch leave it off.
- **One release per commit on `main`.** Squash-merge a branch into one commit with the release summary, so `git log --oneline main` reads as the release history. The one exception is a docs-only change: it merges with no version, patch note or changelog entry, and its summary leaves off `(vX.Y.Z)`.
- **Body:** optional. When present, it explains *why* — the root cause for a fix, the constraint behind a design choice. No change lists that duplicate the diff or the patch note.
- **Never in a commit message:** secrets, tokens, connection strings, customer data (Environment Restrictions in `~/.claude/CLAUDE.md`).
- **Trailers** (`Co-authored-by:` and the like) go after a blank line at the end, if the environment requires them.

Examples from a real history:
```
Add AI response auditor (v0.1.0)
Record judge token usage per audit result (v0.2.0)
Call the judge through the Azure OpenAI v1 Responses API (v0.3.0)
Fix the framework-in-use query on SQL Server (v0.3.1)
Record judge token usage again by upgrading pydantic-ai (v0.3.2)
```

## 3. Pull requests

**Title:** the release commit's summary, with the version: `Fix the framework-in-use query on SQL Server (v0.3.1)`. A docs-only PR has no version. On an open PR the number is only proposed (see [Versions while PRs are open](#versions-while-prs-are-open)).

**Description template:**

```markdown
## Summary
One or two sentences: what changes for a user or caller.

## Why
The problem or request behind it. For a fix: the root cause (debugging.md §1).

## Changes
- The few changes a reviewer should know about — not a file list.

## Version
vX.Y.Z — PATCH | MINOR | MAJOR, because <reason>. Patch note: `docs/patch-notes/X.Y.Z.md`,
or "added with the bump, before merging" while other PRs are due to merge first.
Docs-only: "No version: docs only".

## Upgrade steps
Config changes, SQL to apply, deploy order — or "None".

## Verification
What ran and the result (Verification Before Done in SKILL.md): commands, test counts,
and how the behaviour was exercised locally.

## Security
The threat model table (security-threat-model-and-tests.md §2), or
"No threat model needed: <reason>".

## Docs
Which docs were updated, or "No doc impact: <reason>".
```

Sections with nothing to say stay with their "None" / "No … needed" line,
so a reviewer can see they were considered.

### Versions while PRs are open

A version on an open PR is **proposed**. It becomes final when the PR merges,
and `main` keeps its current version until then. **Merge order** decides the
number, not the order the branches were created or pushed.

- **One PR open:** bump at any time before merging.
- **Several PRs open:** number them in the order they're expected to merge, in the title and description only. From `0.1.0`, three feature PRs are `v0.2.0`, `v0.3.0` and `v0.4.0`. Leave the version file, patch note and changelog alone while a PR waits, so the PRs don't conflict over them.
- **Next to merge:** merge the latest `main` into the branch, take the next number after the one on `main`, and add the bump, patch note and changelog entry as the last commit. Then re-run `check` and squash-merge.
- **Another PR takes the number:** renumber the title and description, plus anything already bumped: the version file and manifests, the patch note's filename and heading, the changelog heading and link, and `(vX.Y.Z)` in the commit summary. A smaller bump may change nothing: after a fix merges as `0.1.1`, the next feature is still `0.2.0`.
- **The bump is always in the PR when it merges** (docs-only excepted). Never merge first and bump `main` in a second commit.

## 4. Patch notes

**Location:** `docs/patch-notes/<version>.md` — one file per release after
`0.1.0` (the greenfield rule in `SKILL.md` means `0.1.0` has none).

**Audience:** the people who deploy, operate, or call the service. Write what
changed in behaviour and what they must do, in plain language. Code-level
detail belongs in the PR.

**Template:**

```markdown
# X.Y.Z: <Short title — the effect, same wording as the commit summary>

## What changed

- **<Behaviour change, in bold as a sentence.>** One short paragraph on what
  it does now, naming any new field, setting, column, or endpoint in `code`.
- ...

<One line on what did NOT change, when a reader might wonder (scoring, API
shape, other endpoints).>

## Why

The problem or request behind the change. For a fix, the **root cause** and
why the fix addresses it — not only the symptom (debugging.md §1, step 8).

## Behaviour to know            <!-- optional: caveats, limits, edge cases, contracts other systems must follow -->

- **<Caveat.>** ...

## Upgrading

1. <Each step in order: config to set, SQL to apply and where, then deploy.>
2. Deploy.

Or: "No config or SQL change. Deploy."

<How to check it worked after deploying: one concrete check.>
```

- Sections in this order. `Behaviour to know` (or `Limits`) only when there's something real to say.
- Name exact settings, columns, files and versions in `code`.
- Every patch note links back from its changelog entry (§5).

## 5. Changelog entries

`CHANGELOG.md` at the root, **newest first**:

```markdown
# Changelog

Follows [Semantic Versioning](https://semver.org). Each release's full
patch note is in `docs/patch-notes/`.

## X.Y.Z

- <What changed, in one to three sentences, for someone scanning releases.>
  <Any action required: "Run `sql/...` before deploying." / "No config or SQL change.">
  [Patch note](docs/patch-notes/X.Y.Z.md)
```

- One `## X.Y.Z` heading per release, matching the version source of truth exactly.
- The entry says whether the release needs action (config, SQL, deploy order) — that's what readers scan for.
- Fixes start with "Fixes …" and name the symptom users saw.

## 6. Monorepos

One repository holding several deployables (e.g. `backend/`, `web/`,
`mobile/`, `firmware/`) that ship together.

- **One version for the whole repo** by default: a root `VERSION` file is the source of truth (`SKILL.md` → Version source of truth), and each package's manifest (`package.json` `version`, Android `versionName`, the firmware's `PROJECT_VER`, the Go build's `-ldflags "-X .../core.Version=..."`) is derived from it or updated in the same commit. Android's `versionCode` is a separate, ever-increasing integer — derive it from the version (`major*10000 + minor*100 + patch`) rather than hand-bumping it. A Flutter app's `pubspec.yaml` `version: x.y.z+build` follows the same rule: `x.y.z` from `VERSION`, the build number derived the same way, since Flutter passes it on as the Android `versionCode` and iOS `CFBundleVersion`. A WPF app reads `<Version>` from `VERSION` in `Directory.Build.props`, and CI passes the same value to `vpk pack --packVersion`, so the assembly, the installer and the update feed agree (`desktop-wpf-security-release.md` §9). A `contracts/` package has no runtime version to bump: its release is the **deployment**, so each public-chain deploy or upgrade gets a patch note listing chain, contract and address, and the matching `deployments/<chainId>.json` change lands in the same commit (`contracts-solidity.md` §7).
- **Independent versions only when packages really release separately** (e.g. firmware ships on its own schedule): then each package has its own `VERSION`, its own `docs/patch-notes/<package>/<version>.md`, and its own section in `CHANGELOG.md` (`## firmware 0.3.1`). Decide this once, in the README; don't mix the two models.
- **Compatibility between packages is part of the release.** When one package depends on another's contract (the app on an API, the API on a device protocol), the patch note's `Behaviour to know` states the minimum compatible version of the other side, and a breaking contract change follows the same rules as an API version bump (`backend-architecture.md` items 2 and 12).
- **Commit summaries name the affected area in words, not a prefix:** "Sign check-in challenges with Ed25519 on the beacon", "Show the projected offset on the mobile home screen". The format in §2 is unchanged — no `feat(firmware):` scopes.
- **One change, one commit, across packages:** a protocol change that touches the API, the app and the firmware is one branch and one squashed release commit, so `main` never holds one side of a contract without the other.
- **CI is path-filtered per package** but the root `check` runs everything before a release (`tooling-and-config.md` §1).

---

## Flags

- A commit straight to `main`, or a branch name outside `<type>/<slug>`
- A summary that names files instead of the effect, isn't imperative, or ends with a period
- A release commit without `(vX.Y.Z)`, or a version that doesn't match the version source of truth, the patch note and the changelog
- A WIP commit carrying a version tag
- A PR merged without its bump (docs-only excepted), or with a number `main` has already used
- Several open PRs that have each already bumped the version file
- Secrets or customer data in a commit message, PR, or patch note
- A PR description missing Verification, Security, or Docs, or with an empty section instead of "None"/"No … needed: <reason>"
- A release after `0.1.0` with no patch note, or a patch note with no changelog entry
- A fix's patch note with no root cause
- Upgrade steps missing for a release that needs config or SQL changes
- A changelog not newest-first, or an entry with no patch-note link
- Monorepo: package manifests whose versions disagree with the root `VERSION`; a contract change merged on one side only; a hand-bumped Android `versionCode` or Flutter build number that went backwards; a WPF `--packVersion` that differs from the assembly `<Version>`; a contract deployment or upgrade with no patch note or no `deployments/` record
