# Debugging

How a bug gets found and fixed in any layer — backend, frontend, or LLM code.
The rule is **evidence first, one change at a time, fix the cause, prove it**.
Proving the fix uses the [Verification Before Done](../SKILL.md#verification-before-done-always-apply)
rule in `SKILL.md`; this file covers everything before that.

Applies to: a bug report, a failing test, an error or stack trace, a wrong
result, a flaky test, or "it's broken" / "this doesn't work".

## Table of contents
1. [The process](#1-the-process)
2. [Where to look](#2-where-to-look)
3. [What counts as a root-cause fix](#3-what-counts-as-a-root-cause-fix)
4. [Stop rules](#4-stop-rules)
5. [Stack tools](#5-stack-tools)
6. [Special cases](#6-special-cases)
- [Flags](#flags)

---

## 1. The process

1. **Reproduce.** Get the exact error, input and steps. Reproduce it locally, and capture it as a **failing test** wherever feasible: a unit test for logic in `service`/`manager`, an integration test for queries, middleware or the envelope on the wire. If it can't be reproduced, gather more evidence (§2) before touching code — no fix for a bug you haven't seen.
2. **Read the evidence.** The full stack trace (not just the last line), the log events for the failing request's `request_id` (`backend-logging.md`), and what changed recently: `git log` / `git diff` since the last known-good version (the `CHANGELOG.md` entry tells you which one).
3. **Locate.** Trace the bad value *backwards* from the symptom to where it's first wrong. Check the input and output at each layer boundary — route → manager → service → repository / adapter — and at the frontend's fetch boundary (Zod parse), hook, and component. The bug lives in the first layer whose output is wrong while its input is right.
4. **One hypothesis at a time.** State it ("the cache returns the stale framework because the key ignores the version"), say what you expect to see if it's true, and check it with the smallest experiment: a log line, a breakpoint, a one-line change. If it's wrong, **revert that experiment before trying the next one** — never stack speculative changes.
5. **Fix the root cause** in the layer that owns it (`backend-architecture.md` → Layer responsibilities). See §3 for what doesn't count.
6. **Regression test.** The test from step 1 must be seen **failing without the fix and passing with it**. If the fix came first, temporarily revert it and confirm the test fails.
7. **Look for siblings.** Search for the same pattern elsewhere (`grep` for the call, the query shape, the copied block). Fix them in the same change or list them for the user.
8. **Prove it and record it.** Run the Verification Before Done rule. The patch note states the **root cause** and why the fix addresses it — not only "fixed X" — and the version bumps per SEMVER (usually PATCH).
9. **Clean up.** Remove temporary logging, prints, breakpoints and experiment code before finishing.

## 2. Where to look

| Evidence | How |
|---|---|
| Logs for one request | Filter on `request_id` (or the caller's correlation ID) — every line in that request carries it (`backend-logging.md` §1). Error-mapper ERRORs have the stack |
| Recent changes | `git log --oneline -- <path>`, `git diff <last-good-tag>..HEAD -- <path>`, `git blame -L` on the failing lines |
| A regression with no obvious cause | `git bisect` with the failing test as the check (`git bisect run <test command>`) |
| Data-dependent bugs | Reproduce with the smallest data that triggers it in the **local** database or a fixture. If production data is needed, ask the user for a sanitised extract — never connect to it (Environment Restrictions) |
| Outbound calls | The adapter's `<provider>.call.*` events: `status`, `duration_ms`, `attempt`. Reproduce against the adapter's fake first |
| Frontend | Network tab (request, status, response body), TanStack Query Devtools (cache key, status, stale data), React DevTools (props/state), console errors, error-boundary logs |
| Android | `adb logcat` filtered by the app's tag/PID, the OkHttp logging interceptor (debug builds only, headers redacted), Android Studio's Network and Layout Inspectors; for BLE, the HCI snoop log (Developer options) and a second phone running nRF Connect to see what the peripheral really advertises |
| Flutter | Flutter DevTools (Inspector, Network, Logging, Performance), `flutter logs`, a debug-only `ProviderObserver` logging provider state changes; for the native side, logcat (as Android) and the Xcode console; for BLE, the same HCI snoop log and nRF Connect as Android |
| WPF (desktop) | The app's log files in `%LOCALAPPDATA%\<App>\logs` (compact JSON — `desktop-wpf-security-release.md` §8); binding errors in the debugger's Output window and Visual Studio's XAML Binding Failures pane (`PresentationTraceSources.TraceLevel="High"` on one binding for detail); Live Visual Tree / Live Property Explorer, or Snoop outside Visual Studio; for a hang, a dump of the UI thread's stack (Visual Studio's Parallel Stacks, or `dotnet-dump`) |
| Solidity / dApps | `forge test -vvvv` traces (every call, revert reason and event), `cast run <tx> --rpc-url <url>` to replay a transaction (read-only), `cast decode-error` for custom-error data, `forge test --debug --match-test <name>` to step through opcodes; for a dApp, the simulation error from `useSimulateContract` and the transaction on the chain's explorer; for the indexer, its cursor and the `chain_id, tx_hash, log_index` rows |
| Firmware | `idf.py monitor` (decodes backtraces with the ELF), the `ESP_LOG` output per tag, core dumps to flash (`idf.py coredump-info`), and a BLE sniffer or nRF Connect to see the radio side |
| Across devices (phone ↔ beacon ↔ API) | Find the boundary first: does the peripheral advertise / answer correctly (nRF Connect), does the phone send what the protocol doc says (logcat / the Xcode console), does the API accept it (`request_id` in the backend logs)? Compare each hop against the shared test vectors before changing code |

## 3. What counts as a root-cause fix

A fix changes the code that produces the wrong result, so the bug can't happen
again by that path. These are **not** fixes — they hide the symptom:

- Catching and swallowing the exception, or broadening `except` / `catch` to make the error go away
- Special-casing the one input from the bug report at the point where it crashed
- Adding a retry, a `sleep`, or a longer timeout around something that fails for a deterministic reason
- Loosening validation, a type, or a schema so the bad value is accepted
- Skipping, deleting, or weakening a test (or an assertion) so the suite goes green
- Adding a `null`/`None` check where the value should never have been null — find out why it was
- Prompt tweaks for an LLM failure with no eval run to show the change helps (§6)

A symptom-level guard is acceptable **in addition to** a root-cause fix (defence
in depth), or as a stated, temporary mitigation when the user agrees the cause
will be fixed separately — never silently instead of one.

## 4. Stop rules

- **After 3 failed hypotheses, stop.** Step back and question the assumptions — the reproduction, the layer you think owns it, the architecture. Tell the user what was tried, what was ruled out, and what evidence is missing, instead of continuing trial and error.
- **If the fix needs a restricted action** (a production or cloud database, a cloud resource, a real secret), stop and ask the user to do that part, per the Environment Restrictions. Debug against local only.
- **If the "fix" would change behaviour a client depends on**, it's a breaking change, not a bug fix — raise it with the user before making it (`backend-architecture.md` items 2 and 12).
- **If the bug is a security issue** (an auth bypass, data exposure, injection), say so plainly, tag it with its OWASP ID, and load `security-owasp.md` before fixing.

## 5. Stack tools

| Stack | Re-run fast | Inspect | Notes |
|---|---|---|---|
| **Python** | `pytest path::test -x`, `pytest --lf` (last failed), `-k <expr>` | `breakpoint()`, VS Code debugger (`.vscode/launch.json`), `pytest --pdb` | Async: `PYTHONASYNCIODEBUG=1` surfaces un-awaited coroutines. SQLAlchemy SQL: set `sqlalchemy.engine` to DEBUG locally |
| **TypeScript (Hono)** | `vitest run -t "<name>"`, `vitest --watch` | `node --inspect`, VS Code debugger | Reproduce a route without a server: `await app.request('/v1/orders', { method: 'POST', body })` |
| **C# (.NET / EF Core)** | `dotnet test --filter "FullyQualifiedName~<name>"` | Debugger, `query.ToQueryString()` to see the SQL | `EnableSensitiveDataLogging()` only in Development (`backend-aspnet-setup.md` §3) |
| **Frontend** | `vitest run -t "<name>"`, Playwright `--grep` | React DevTools, TanStack Query Devtools, Playwright `--trace on` + trace viewer | Render bugs: check whether the error boundary or `isError` caught it (`frontend-app-shell-and-quality.md` §18) |
| **Go (Gin)** | `go test ./tests/<feature>/ -run 'TestName/subcase' -count=1 -v`, `-race` for anything concurrent | Delve (`dlv test`), VS Code Go debugger | Reproduce a route without a server: `httptest.NewRecorder()` + `gateway.ServeHTTP(w, req)`. `-count=1` defeats the test cache when a run looks stale |
| **Android (Kotlin)** | `./gradlew :app:testDebugUnitTest --tests "*ViewModelTest.name*"` | Android Studio debugger, logcat, Layout Inspector | BLE bugs are often callback-thread or GATT-queue ordering issues — log each GATT op's start/finish with its status code before guessing (`mobile-android-ble.md` §6) |
| **Flutter (Dart)** | `flutter test test/features/<name>/ --plain-name "<name>"` | VS Code Dart debugger, DevTools, `ProviderObserver` | An `UnmountedRefException` or a "setState after dispose" means async work outlived its provider or widget — find the missing `ref.mounted`/`context.mounted` check (`mobile-flutter.md` §2) instead of catching it. BLE: log each operation's start/finish and check that the connection subscription is cancelled (`mobile-flutter-ble.md` §6) |
| **WPF (.NET desktop)** | `dotnet test tests/<App>.Tests --filter "FullyQualifiedName~<ViewModelTest>"` — reproduce in a ViewModel test before touching XAML | Visual Studio debugger, Live Visual Tree, XAML Binding Failures, Snoop | A frozen window is almost always a `.Result`/`.Wait()` deadlock or synchronous I/O on the UI thread — find it in the UI thread's stack (`desktop-wpf.md` §3) rather than adding `Task.Run` around it. A value that never shows up is usually a binding error, not a ViewModel bug: check the Binding Failures pane first. A collection change from a background thread throws `NotSupportedException` — the `await` that left the UI thread is the cause |
| **Solidity (Foundry)** | `forge test --match-test <name> -vvvv`; reproduce a live bug as a fork test pinned to the block before it (`vm.createSelectFork`, local only) | `-vvvv` traces, `forge test --debug`, `cast run` on the failing tx, `console.log` from `forge-std` (tests only, never left in `src/`) | A revert with no reason is usually a failed low-level call or an out-of-gas in a sub-call — read the trace bottom-up. A test that passes but shouldn't: check `vm.prank` only covers the next call and `vm.expectRevert` the very next one. Never debug by broadcasting to a testnet (Environment Restrictions) |
| **Firmware (ESP-IDF)** | Host-target Unity test for the logic (`linux` target), then `idf.py -p <port> flash monitor` | `idf.py monitor` backtrace decoding, USB-Serial-JTAG + OpenOCD/GDB on the C3/S3/C6 (`idf.py openocd` + `idf.py gdb`), core dump | Task watchdog and stack-overflow resets show as reboot loops — check `esp_reset_reason()` and raise `CONFIG_ESP_MAIN_TASK_STACK_SIZE` only after measuring with `uxTaskGetStackHighWaterMark` |

Prefer the project's own scripts (`package.json` scripts, `Makefile`, `Taskfile.yml`, `.vscode/tasks.json`) over these raw commands when they exist.

## 6. Special cases

- **Flaky tests are bugs.** Find the shared state, ordering dependency, real clock, or real network call. Fix it with isolation, a fake clock, or the adapter fake — never a retry decorator or a `sleep`. Run the test repeatedly to prove it's stable — `pytest --count=50` (pytest-repeat), `vitest run --repeats 50` on the test, `dotnet test` in a loop.
- **LLM output bugs.** Reproduce with the exact inputs, the pinned model ID, and the prompt version. Expect nondeterminism, so judge a fix on an eval set rather than one run (`security-llm-agentic.md`). Check the input to the model (retrieval, masking, truncation) before blaming the prompt.
- **"Works locally, fails deployed."** Compare config and environment, not code: env vars, feature flags, versions of the runtime and dependencies, data shape, permissions. Gather the deployed logs by `request_id`. Never reproduce it by pointing local code at a shared or cloud resource.
- **Concurrency and race bugs.** Reproduce with parallel requests in a test (e.g. `asyncio.gather` / `Promise.all` on the same key). Typical causes are a missing unique constraint, check-then-act without a transaction, or idempotency handled only in memory.

---

## Flags

- A bug fix with no regression test, or a regression test never seen failing
- A fix at the crash site when the bad value came from an earlier layer
- Broadened `except`/`catch`, swallowed errors, or added `None`/`null` checks with no explanation of why the value was missing
- A retry, `sleep`, or timeout increase used to fix a deterministic failure or a flaky test
- A test skipped, deleted, or its assertion weakened in the same change as the fix
- Validation, types, or schemas loosened to accept the bad input
- Several speculative changes left in the diff, beyond the one that fixed it
- Leftover debug prints, temporary logging, or breakpoints
- A patch note that doesn't state the root cause
- The same bug pattern left elsewhere without a fix or a note to the user
- Production or cloud data accessed directly to debug
- "Fixed" claimed without the Verification Before Done evidence
