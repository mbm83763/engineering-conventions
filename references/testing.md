# Testing

Every kind of test the house uses, which stacks each applies to, where it
lives and when it runs. The layer files still own the rules for the tests
they describe (unit, integration, frontend layers, security, logs, LLM evals).
This file owns the kinds that cut across layers: smoke, contract,
property-based and fuzz, load and performance, mutation, and visual regression.

## Table of contents
1. [Kinds of tests](#1-kinds-of-tests)
2. [Where each kind runs](#2-where-each-kind-runs)
3. [Smoke tests](#3-smoke-tests)
4. [Contract tests](#4-contract-tests)
5. [Property-based and fuzz tests](#5-property-based-and-fuzz-tests)
6. [Load and performance tests](#6-load-and-performance-tests)
7. [Mutation testing](#7-mutation-testing)
8. [Visual regression](#8-visual-regression)
- [Flags](#flags)

---

## 1. Kinds of tests

"Web and API" means FastAPI, Azure Functions, Hono, ASP.NET Core and Go
backends plus the React frontend. The stage names (`check`, PR CI, nightly,
after deploy, before release) are defined in §2.

| Kind | Proves | Applies to | Lives in | Runs in | Rules |
|---|---|---|---|---|---|
| Static checks | Lint, format and types are clean | Every stack | Tool config | `check` | `tooling-and-config.md` §1 |
| Unit | One service, manager, hook, schema or util is right, with its dependencies faked | Every stack | `tests/<feature>/`; frontend co-located | `check` | `backend-architecture.md` → Testing structure; `frontend-app-shell-and-quality.md` §17 |
| Integration | Route, middleware and a real local database work together | Backends, WPF | `tests/<feature>/` | `check` | `backend-architecture.md` → Testing structure |
| Security | Authz, injection, webhooks, error bodies and the rest of the minimum set | Every backend; LLM code | `tests/<feature>/`, `tests/security/` | `check` | `security-threat-model-and-tests.md` §4 |
| Log | The events that matter are logged and secrets never are | Backends | `tests/<feature>/` | `check` | `backend-logging.md` §8 |
| Regression | A fixed bug stays fixed; seen failing before the fix | Every stack | Next to the code's other tests | `check` | `debugging.md` §1 |
| Query count | A list endpoint runs a fixed number of queries, not one per row | Backends | `tests/<feature>/` | `check` | §6 |
| Property-based (bounded) | Invariants hold for generated inputs | Web and API | Next to the unit tests | `check` | §5 |
| Contract (drift) | The committed OpenAPI spec and generated client types match the code | Web and API | `docs/reference/openapi.json`, `tests/contract/` | `check` | §4 |
| Contract (breaking change, conformance) | No breaking change inside a version; every response matches the spec | Web and API | `tests/contract/` | PR CI | §4 |
| End-to-end | A critical user flow works through the real UI | React; Flutter and WPF UI suites | `e2e/` | PR CI | `frontend-app-shell-and-quality.md` §17 |
| Accessibility | Key screens meet WCAG 2.2 AA | React, mobile, desktop | Inside the E2E specs | PR CI | `frontend-ux.md` §27 |
| Visual regression | Key screens look the same as the approved baseline | React (Flutter goldens: `mobile-flutter.md` §10) | `e2e/visual/` | PR CI | §8 |
| Smoke | A started or deployed app basically works | Web and API | `tests/smoke/`, `e2e/smoke/` | PR CI, after deploy | §3 |
| Fuzz (deep) | Parsers and the API survive large volumes of hostile input | Web and API; Solidity and firmware in their files | Same as property-based | Nightly | §5 |
| Mutation | The tests catch planted bugs in core logic | Python, TypeScript, .NET | Tool config | Nightly, on demand | §7 |
| Load and performance | Latency and error budgets hold at the expected load | Backends; React (Lighthouse) | `perf/` | Nightly, before release | §6 |
| Microbenchmark | A proven hot path didn't get slower | Any stack, hot paths only | `perf/bench/` | On demand | §6 |
| LLM evals | The model can't be talked out of its authority | LLM and agent code | `tests/security/` | When a prompt or model changes | `security-threat-model-and-tests.md` §4 |
| Device and on-target | Radio, BLE, timing and real-hardware behaviour | Android, Flutter, firmware | Per stack file | When a device is attached | `mobile-android.md`, `mobile-flutter.md` §10, `firmware-esp-idf.md` |
| Snapshot | — | Not used | — | — | Never a substitute for asserting behaviour (`frontend-app-shell-and-quality.md` §17) |
| Acceptance (UAT) | The feature meets the business need | People, not the suite | The PR's Summary and Verification | Before release | Signed off by the requester; the agent reports what it verified and what a person still has to check |

---

## 2. Where each kind runs

| Stage | What runs | Who runs it | Budget |
|---|---|---|---|
| **`check`** (local, and the first CI job on every PR) | Static checks, unit, integration, security, log, regression, query count, bounded property-based, contract drift | The agent and the developer, before saying done | Under 5 minutes. Anything slower moves to PR CI |
| **PR CI** (after `check` passes) | E2E with accessibility and visual regression in the Playwright container; contract conformance and breaking-change checks; smoke against the app the job started; mutation on changed core files | CI | Under 20 minutes |
| **Nightly** (scheduled CI) | Deep fuzz and property runs; full mutation; the k6 baseline against the app the job started with seeded data; Lighthouse CI | CI | — |
| **After deploy** | Smoke against the deployed environment | The pipeline, never the agent (deploys are restricted, see the Environment Restrictions) | Under 60 seconds |
| **Before release / on demand** | k6 stress and soak; acceptance sign-off | The user, against local or a sandbox they name | — |

- **Task names.** Next to `check`, a project that has these kinds defines `test:smoke`, `test:contract`, `test:e2e`, `test:fuzz`, `test:perf` and `test:mutation` in the same place as `check` (`Taskfile.yml`, `package.json` scripts or the `Makefile`). Like `check`, none of them modifies files.
- **Keep `check` fast.** Slow kinds are excluded from it by marker or project, not by deleting them: pytest `-m "not smoke and not fuzz"`, a separate Vitest project, an xUnit `[Trait("Category", "Smoke")]` filter, a Go build tag.
- **Scheduled pipelines follow the same rules as PR pipelines:** OIDC instead of stored credentials, pinned actions, no secrets in logs (`security-cicd-and-deploy.md` §1–2).
- **What the agent runs.** Everything in `check` and PR CI can run locally against local services. A stage that needs a deployed environment is reported as unverified, with the exact command for the user (Verification Before Done in `SKILL.md`).

---

## 3. Smoke tests

A smoke test answers one question fast: is this running app alive and wired
up? It isn't a second E2E suite.

**What a backend smoke suite checks**, in this order, each with a 5-second timeout:

1. `GET /health` returns 200. This is liveness: it calls no dependencies and is public (`security-threat-model-and-tests.md` §4 lists it in `PUBLIC_ROUTES`).
2. `GET /ready` returns 200. This is readiness: one cheap query per dependency (`SELECT 1`, a cache ping). It returns 503 when one is down.
3. One authenticated read on a core list endpoint (`?limit=1`) returns 200 in the house envelope.
4. An unauthenticated call to the same endpoint returns 401. This proves the auth middleware is wired in this deployment.

**What a frontend smoke suite checks** (Playwright tests tagged `@smoke`): the app shell loads with no console errors, the sign-in page renders, and one authenticated page renders data.

**Rules:**
- **Read-only, always.** A smoke test never creates, changes or deletes data, so the pipeline can run it against any environment. A check that needs a write belongs in E2E, not here.
- **The target comes from `SMOKE_BASE_URL`**, defaulting to the local dev URL. The agent runs smoke tests against local only. After a deploy, the pipeline runs them.
- **The credential is a dedicated smoke identity with read-only scope**, read from `SMOKE_TOKEN`. Locally it comes from `.env`; in the pipeline it comes from the secret store. It is never committed and never logged.
- **Health bodies are minimal:** `{"status": "ok"}` and nothing else. No versions, hostnames, dependency names or connection strings, because these routes are public (`security-web-api.md` A02). Health and readiness requests stay out of the request log (`backend-logging.md` rule 10).
- **No retries that hide a failure.** One failed check fails the run. The deploy pipeline treats a failed smoke run as a failed deploy.

```python
# tests/smoke/test_smoke.py — read-only; excluded from `check` by the marker
import os

import httpx
import pytest

pytestmark = pytest.mark.smoke
BASE = os.environ.get("SMOKE_BASE_URL", "http://localhost:8000")


def test_health_and_ready() -> None:
    assert httpx.get(f"{BASE}/health", timeout=5).status_code == 200
    assert httpx.get(f"{BASE}/ready", timeout=5).status_code == 200


def test_authenticated_read(smoke_token: str) -> None:
    r = httpx.get(f"{BASE}/api/v1/orders", params={"limit": 1},
                  headers={"Authorization": f"Bearer {smoke_token}"}, timeout=5)
    assert r.status_code == 200
    assert "data" in r.json()


def test_auth_is_wired() -> None:
    assert httpx.get(f"{BASE}/api/v1/orders", params={"limit": 1}, timeout=5).status_code == 401
```

The same four checks are an xUnit class with `[Trait("Category", "Smoke")]` and an `HttpClient`, a Vitest file in a `smoke` project, and a Go test file behind `//go:build smoke`.

---

## 4. Contract tests

The contract is the **OpenAPI 3.1 spec, committed at `docs/reference/openapi.json`**
and generated from the code. Three tests keep the code, the spec and the
consumers in step.

**Where the spec comes from:**

| Stack | Generated by |
|---|---|
| FastAPI / Azure Functions | `app.openapi()` (FastAPI), written to the file by a small export script in the project. Function apps without FastAPI keep a hand-written spec |
| Hono | Routes declared with `@hono/zod-openapi`, so the spec comes from the same Zod schemas as validation |
| ASP.NET Core | `Microsoft.AspNetCore.OpenApi` with build-time generation (`Microsoft.Extensions.ApiDescription.Server`) |
| Go (Gin) | Hand-written. The conformance test below is what keeps it true |

**1. Drift (in `check`).** A test generates the spec and compares it with the committed file. When they differ, the test fails with "regenerate and commit `docs/reference/openapi.json`". A check never writes the file; the `fix` task does.

**2. Breaking changes (PR CI).** Compare the PR's spec with `main`'s:

```sh
oasdiff breaking main-openapi.json docs/reference/openapi.json --fail-on ERR
```

A breaking change inside `v1` fails the job. The fix is a new `v2` route (API item 2), not an edited `v1` (API item 12). A deliberate break also bumps MAJOR (Versioning & Documentation Policy in `SKILL.md`) and gets an Upgrading section in its patch note (`git-and-release.md` §4).

**3. Conformance (PR CI, local only).** Schemathesis calls every operation in the spec against the app the job started, with a local test identity, and checks that every response matches its documented schema and status codes:

```sh
schemathesis run http://localhost:8000/openapi.json --checks all \
  -H "Authorization: Bearer $LOCAL_TEST_TOKEN"
```

It sends generated input, including writes, so it runs only against a local app on a local test database (Environment Restrictions; `security-threat-model-and-tests.md` §5). The interactive docs stay off outside local (`security-web-api.md` A02). CI starts the app with `ENVIRONMENT=local`, or Schemathesis reads the committed spec file instead.

**Consumers:**
- **The house React app** generates types from the committed spec with `openapi-typescript` into `src/lib/api/schema.d.ts`, which is committed and drift-checked like the spec. Each Zod response schema is pinned to the contract, so a contract change breaks `tsc`, not production:

  ```ts
  export const orderSchema = z.object({ /* … */ }) satisfies z.ZodType<components['schemas']['Order']>;
  ```
- **Its form schemas** are generated from the same spec, because types can't carry limits: `maxLength: 80` becomes plain `string`, so `tsc` passes a form that says `.max(100)` and users get a `422`.
  - Generate the Zod input schemas into `src/lib/api/generated/`, committed and drift-checked like the types.
  - Use Hey API (`@hey-api/openapi-ts` with the `zod` plugin) or Orval (`client: 'zod'`), version pinned exactly. Both emit Zod 4 and keep length, range and format limits. Take only the Zod output; requests still go through the app's own API layer.
  - Neither turns `additionalProperties: false` into `z.strictObject`, so the backend is what rejects unknown fields (`security-web-api.md` API3).
  - Forms build on them as in `frontend-data-layer.md` §4.
- **A consumer outside the repo** (another team's service, a partner) gets consumer-driven contracts with Pact: the consumer's tests write pact files, and the provider's CI verifies them. A Pact Broker is a shared service, so the user sets it up. The agent never publishes to one.
- **Webhooks** (API item 14) are part of the contract: their payloads go in the spec's `webhooks` section and follow the same breaking-change rule.

---

## 5. Property-based and fuzz tests

An example test checks one input. A property test states a rule and lets the
tool hunt for an input that breaks it. A fuzz test is the same idea aimed at
crashes, run for a long time.

| Stack | Tool |
|---|---|
| Python | Hypothesis |
| TypeScript (Hono, React) | fast-check, with `@fast-check/vitest` |
| .NET | FsCheck (`FsCheck.Xunit`) |
| Go | Native fuzzing (`func FuzzX(f *testing.F)`, `go test -fuzz`) |
| Any HTTP API | Schemathesis (§4), which generates requests from the spec |
| Solidity, firmware | `contracts-solidity.md` §5, `firmware-esp-idf.md` |

**What gets a property test:**

| Target | Property |
|---|---|
| Parsers and importers (CSV, XML, headers, uploaded files) | Never crashes; bad input raises only the parser's own validation error |
| Request schemas (Pydantic, Zod, FluentValidation) | Any input is either accepted or rejected with a schema-shaped error, never a 500 |
| Serialization, public IDs, pagination cursors | Round trip: `decode(encode(x)) == x`. A tampered cursor or ID is rejected |
| Money, tax, rounding, date and time-zone maths | Invariants: splits sum to the total, rounding never loses or invents a cent, a UTC round trip keeps the instant |
| State machines | No sequence of allowed transitions reaches a state the rules forbid |
| Owner-scoped queries and guards | For any two owners, one never sees the other's rows (A01 / API1) |
| A rewritten or optimised function | Oracle: same output as the simple version it replaced |

**Rules:**
- **Bounded in `check`, deep at night.** `check` uses each tool's default (about 100 examples) with a fixed seed in CI, so runs are repeatable. The nightly run raises the count (Hypothesis `max_examples=10_000`, fast-check `numRuns: 10_000`) and fuzzes Go targets with `-fuzztime=10m`.
- **Every failure becomes a fixed example**: `@example(...)` in Hypothesis, `examples` in fast-check, the input file in Go's `testdata/fuzz/`, committed. That is the regression test (`debugging.md` §1).
- **Generated input never leaves the machine.** Tests that touch the database use the local test database inside a rolled-back transaction. Injection-style strategies follow the non-destructive payload rule (`security-threat-model-and-tests.md` §4).
- **Narrow the input; don't filter it.** Generate the valid range directly (`st.integers(min_value=1, max_value=1000)`, `fc.integer({ min: 1, max: 1000 })`) instead of rejecting most generated values. Heavy filtering makes the tool give up quietly.

```python
from datetime import UTC, datetime

from hypothesis import example, given, strategies as st

@given(st.integers(min_value=1, max_value=2**63 - 1), st.datetimes(timezones=st.just(UTC)))
@example(1, datetime(1970, 1, 1, tzinfo=UTC))  # found by the nightly run, kept as a regression
def test_cursor_round_trips(row_id: int, created_at: datetime) -> None:
    assert decode_cursor(encode_cursor(row_id, created_at)) == (row_id, created_at)
```

```ts
test.prop([fc.integer({ min: 1, max: 100_000_000 }), fc.integer({ min: 1, max: 12 })])(
  'instalments always sum to the total', (totalCents, parts) => {
    const split = splitInstalments(totalCents, parts);
    expect(split.reduce((a, b) => a + b, 0)).toBe(totalCents);
  });
```

---

## 6. Load and performance tests

**Query count (in `check`).** Every list endpoint has an integration test that asserts the number of queries for a page of 50 rows. The count stays fixed as rows grow, which catches N+1 (`backend-database.md` §5). Count with SQLAlchemy's `before_cursor_execute` event, a Drizzle logger in tests, an EF Core `DbCommandInterceptor`, or a counting `pgx` `QueryTracer` (or `database/sql` driver wrapper) in Go.

**Load tests (k6, one tool for every backend).** Scripts live in `perf/<scenario>.js` and read the target from `BASE_URL`. Budgets are k6 `thresholds`, so a broken budget fails the run:

```js
// perf/orders-read.js
export const options = {
  scenarios: { baseline: { executor: 'constant-arrival-rate', rate: 50, timeUnit: '1s', duration: '5m', preAllocatedVUs: 50 } },
  thresholds: { http_req_duration: ['p(95)<300'], http_req_failed: ['rate<0.01'] },
};
```

| Scenario | Load | Result |
|---|---|---|
| `baseline` | The expected peak rate, written at the top of the script with where the number came from, for 5 minutes | Pass or fail against the budgets |
| `stress` | Ramp to 2× the peak and beyond | The breaking point, reported. Not pass or fail |
| `soak` | The expected rate for 1 hour | Memory growth, connection-pool exhaustion, slow leaks. Before a release that changes pooling, caching or background jobs |

**Starting budgets** (each project tunes them and writes them in its `perf/README.md`): reads p95 < 300 ms, writes p95 < 800 ms, error rate < 1%.

**Rules:**
- **Local or a sandbox the user names, nothing else.** A load test against a shared, staging or production environment is a denial of service for everyone else on it. The agent never runs one there, and a `localhost` target gets the tunnel check first (Environment Restrictions).
- **Seed realistic volume.** A seed script loads the local database with the row counts written in `perf/README.md`. Never copy production data.
- **Compare like with like.** Local numbers are compared with the previous run on the same machine with the same seed, not with production. A p95 that is more than 20% worse than the last baseline is a finding.
- **Microbenchmarks only for proven hot paths** (pytest-benchmark, Vitest `bench`, BenchmarkDotNet, Go `testing.B`), kept in `perf/bench/` and compared with a stored baseline. Never in `check`.

**Frontend.** Lighthouse CI runs nightly against `vite build && vite preview` on the CI machine, with assertions for the Core Web Vitals targets in `frontend-ux.md` §28: LCP < 2.5 s and CLS < 0.1. Lab runs can't measure INP, so Total Blocking Time < 200 ms stands in for it. A JavaScript budget for the main chunk (starting at 200 KB gzipped) fails the build when a dependency bloats it.

---

## 7. Mutation testing

A mutation tool makes small changes to the code (flips a `<`, drops a
condition, returns early) and reruns the tests. A change the tests don't catch
is a "surviving mutant": code the tests run but don't actually check.

| Stack | Tool |
|---|---|
| Python | mutmut |
| TypeScript (Hono, React `lib/` and hooks) | StrykerJS (`@stryker-mutator/vitest-runner`) |
| .NET | Stryker.NET (`dotnet stryker`) |
| Go | Not required; no tool is house standard yet |

**Rules:**
- **Core logic only:** services, managers, strategies, guards, state machines, validators, money and date maths, and shared `lib/` utils. Not routes, generated code, migrations, UI components or config.
- **Never in `check`.** Mutation runs nightly over the core paths, and in PR CI on changed core files only (StrykerJS `--incremental`, Stryker.NET `--since`, mutmut with the changed paths).
- **The score ratchets.** The first run sets the threshold at the measured score. It only rises after that, and a PR that lowers it fails. New core modules start at 70% or higher.
- **Every surviving mutant gets a decision.** It is either a missing test (write it) or an equivalent mutant that changes nothing observable (exclude it with the tool's ignore comment and a reason). A survivor in an auth guard, an owner check or a money calculation is a High finding.
- **Line coverage isn't the goal.** Coverage shows what ran; mutation shows what was checked. Neither number replaces reading the tests.

---

## 8. Visual regression

Playwright's `expect(page).toHaveScreenshot()` compares a screen with an
approved baseline image.

**What gets a baseline**, not every component:
- The key screens of each E2E critical flow (`frontend-app-shell-and-quality.md` §17).
- The worst-case data dev route from the same section, which is how its layout check stops being "by eye only".
- Each at tablet and desktop widths, in light and dark mode.

**Rules:**
- **Baselines are made and compared in one place:** the pinned Playwright Docker image (`mcr.microsoft.com/playwright:v<version>-noble`), on Linux. Fonts render differently on each OS, the same reason Flutter goldens run on one OS (`mobile-flutter.md` §10). On Windows without Docker, report visual tests as unverified and give the Docker command.
- **Remove what changes between runs:** `animations: 'disabled'` and `caret: 'hide'`, a fixed clock (`page.clock.setFixedTime`), seeded data, and `mask` over anything still dynamic (live timestamps, remote avatars). Tolerance stays small (`maxDiffPixelRatio: 0.01`). A flaky screenshot gets its cause fixed, not its tolerance raised.
- **A baseline update is reviewed like code.** `--update-snapshots` output goes in its own commit in the PR, and the reviewer looks at the diff images. Never regenerate baselines just to turn CI green.
- **Screenshots add to behaviour assertions; they never replace them.** A test that only takes a screenshot is the snapshot anti-pattern (`frontend-app-shell-and-quality.md` §17).

---

## Flags

- A project with no `test:smoke`, or a smoke test that writes data, retries until green, or runs against a non-local target from the agent
- A `/health` or `/ready` body that exposes versions, hostnames, dependency names or connection details
- A smoke credential that is committed, logged, or has more than read scope
- No committed OpenAPI spec for an HTTP API, or no drift test keeping it in step with the code
- A breaking change inside `v1` that passed review, or `oasdiff` missing from PR CI
- Schemathesis or any generated-input tool pointed at a non-local environment
- Frontend response types written by hand when a committed spec exists, or a Zod response schema not pinned to the spec's type
- A form's Zod input schema written by hand when a committed spec exists
- A parser, importer, cursor, ID encoder or money calculation with example tests only
- A property-test failure fixed without the failing input kept as an explicit example
- A property test that filters away most generated input instead of generating the valid range
- A list endpoint with no query-count test
- A load test against a shared, staging or production environment, or with no thresholds (a run that can't fail)
- Load numbers compared across machines or data volumes, or production data used as seed data
- Mutation testing in `check`, a mutation threshold that went down, or a surviving mutant in an auth, owner or money path left undecided
- Visual baselines made on a developer's own OS, unmasked dynamic content, or a baseline update with no reviewed diff
- A screenshot test with no behaviour assertion beside it
- A slow kind of test (smoke, fuzz, load, mutation, visual) inside `check`, pushing it past 5 minutes
