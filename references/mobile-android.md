# Mobile: Android (Kotlin + Jetpack Compose)

House conventions for native Android apps: Kotlin, Jetpack Compose,
ViewModel + `StateFlow`, Hilt, Retrofit/OkHttp + kotlinx.serialization, and
Android BLE. The app is a client of a house backend: it speaks the same
`{data, meta, error}` envelope and the same auth model
(`backend-architecture.md` API items 6, 9, 16; `security-topics.md` §2).

UX laws and accessibility apply to screens exactly as to pages
(`frontend-ux.md`); this file adds only what is Android-specific. Tooling and
the `check` command are in `tooling-and-config.md` §9.

**Flutter apps** use `mobile-flutter.md`; this file still governs their
`android/` host project (manifest, network security config, exported
components, Gradle, signing).

## Table of contents
1. [Folder structure](#1-folder-structure)
2. [Layering and state](#2-layering-and-state)
3. [Networking and the envelope](#3-networking-and-the-envelope)
4. [Tokens and secret storage](#4-tokens-and-secret-storage)
5. [Network security](#5-network-security)
6. [Bluetooth LE](#6-bluetooth-le)
7. [Logging](#7-logging)
8. [Config, build types and release](#8-config-build-types-and-release)
9. [Testing](#9-testing)
10. [UX and accessibility](#10-ux-and-accessibility)
11. [OWASP Mobile Top 10 mapping](#11-owasp-mobile-top-10-mapping)
- [Flags](#flags)

---

## 1. Folder structure

Feature-based, mirroring the backend and web folders. One `:app` module to
start; split into Gradle modules (`:core:network`, `:feature:checkin`) only
when build times or ownership actually demand it (Scope rule).

```
app/src/main/kotlin/<package>/
  App.kt                      # @HiltAndroidApp
  MainActivity.kt             # single activity, hosts the NavHost
  core/
    config/AppConfig.kt       # typed config from BuildConfig (§8)
    network/                  # OkHttp client, Retrofit, envelope parsing, auth interceptor + authenticator
    auth/                     # token store (§4), session state
    ble/                      # scanner, GATT client + operation queue (§6)
    ui/                       # theme, design tokens, shared composables
    di/                       # Hilt modules for core
  feature/
    <name>/
      data/                   # <Name>Api (Retrofit interface), DTOs, <Name>Repository impl
      domain/                 # models, repository interface, use cases (only if logic is shared/non-trivial)
      ui/                     # <Name>Screen.kt, <Name>ViewModel.kt, <Name>UiState.kt, components/
app/src/test/                 # JVM unit tests, mirroring feature/<name>/
app/src/androidTest/          # Compose UI + instrumented tests
```

- A feature never imports another feature's `data/` or `ui/` internals; shared pieces move to `core/` (same rule as the frontend, `frontend-data-layer.md` §1).
- DTOs (`@Serializable` wire shapes) stay in `data/`; screens and ViewModels use domain models. Mapping happens in the repository.

## 2. Layering and state

| Layer | Responsibility | Never |
|---|---|---|
| **Screen** (`@Composable <Name>Screen`) | Collects `uiState` with `collectAsStateWithLifecycle()`, renders, forwards user intents as ViewModel calls | Calling repositories, launching coroutines for business work, holding state that must survive rotation |
| **Presentational composables** (`components/`) | Pure rendering from parameters; local UI state only (`remember { mutableStateOf(...) }` for a toggle) | Taking a ViewModel as a parameter |
| **ViewModel** (`@HiltViewModel`) | Owns one `StateFlow<UiState>`, calls repositories/use cases in `viewModelScope`, maps results and errors to state | Android `Context`, `View`s, or navigation objects; exposing `MutableStateFlow` |
| **Repository** | One source of truth per resource: API + local cache, maps DTO ↔ domain, maps envelope errors to domain errors | UI types, `LiveData` |

- **UI state is one sealed interface per screen** (`Loading`, `Content(...)`, `Error(message)`), exposed as `StateFlow` — never several independent flows the screen has to combine.
- **One-off effects** (navigate, show a snackbar) go through a `Channel` received as a `Flow`, not a state flag that has to be reset.
- **Coroutines:** `viewModelScope` in ViewModels; injected `CoroutineDispatcher`s (never `Dispatchers.IO` hard-coded), so tests can swap them; suspend functions are main-safe.
- **Navigation:** Navigation Compose with type-safe routes (`@Serializable` route objects). Arguments are IDs, never whole objects.
- **DI:** Hilt constructor injection everywhere; `@Binds` interfaces to implementations so tests substitute fakes (Dependency Inversion).

## 3. Networking and the envelope

- **One OkHttp client** (Singleton in `core/network`) with timeouts set explicitly (connect 10 s, read 20 s), the auth interceptor, and — in debug builds only — a logging interceptor with `Authorization`/`Cookie` redacted (§7).
- **Retrofit + kotlinx.serialization** converter; `Json { ignoreUnknownKeys = true }` so new optional response fields (API item 12) never crash old app versions.
- **The envelope is parsed once**, in `core/network`: a call adapter or a `safeApiCall {}` wrapper turns `{data, meta, error}` into `ApiResult.Success(data, meta)` / `ApiResult.Failure(code, message)`. Repositories map `error.code` to domain errors; screens never see HTTP status codes or raw bodies.
- **Auth:** an interceptor adds `Authorization: Bearer <access>`; an OkHttp `Authenticator` handles 401 by refreshing **once** (single-flight, behind a `Mutex`: inside it, first compare the failed request's token with the current one, and only refresh if they're the same), retries the request once, and on refresh failure clears the session and routes to login.
- **Idempotent writes** send an `Idempotency-Key` header (a UUID generated per user action, reused on retry) wherever the API supports it (API item 7).
- **No user-controlled base URLs.** The base URL comes from `AppConfig`; deep links or server responses never change where requests go.

## 4. Tokens and secret storage

- **Tokens** (access + refresh) live in a `TokenStore` backed by **DataStore, encrypted with Tink AEAD (`AES256_GCM` template) whose key is in the Android Keystore** (`AndroidKeysetManager` + `android-keystore://` master key). `EncryptedSharedPreferences` is deprecated — don't start new code on it.
- **Access tokens may be held in memory**; only the refresh token needs to persist. Clear both on logout, on refresh failure, and when the server revokes the session.
- **Device-bound keys** (when the app must prove it's the same device) are generated *in* the Keystore (`KeyGenParameterSpec`, `setIsStrongBoxBacked(true)` where available, falling back to TEE) and never exported. These keys are EC/RSA, which a quantum computer breaks. That's acceptable for a device-binding proof verified in real time, provided the server stores each key's algorithm and verifies from a config allow-list (`security-topics.md` §11). A per-install ID (`UUID.randomUUID()` stored in the encrypted store) is an identifier, not a secret.
- **Nothing secret ships in the APK** — API keys, signing keys, shared secrets. An APK can be unpacked; R8 is not protection (`security-topics.md` §8).
- **No sensitive data in** logs, screenshots of sensitive screens (`FLAG_SECURE` on screens showing credentials or reset codes), the clipboard (mark copied codes sensitive: `ClipDescription.EXTRA_IS_SENSITIVE`), notifications, or backups and device transfers (below).
- **Backups and transfers:** always set both `android:allowBackup="false"` and `android:dataExtractionRules`. On Android 12+ `allowBackup` alone doesn't stop the phone-to-phone transfer on some makers' devices. The rules exclude the keyset preferences and the token DataStore under `<cloud-backup>` **and** `<device-transfer>`.
- **Biometric unlock** (if used) gates a Keystore key with `setUserAuthenticationRequired(true)`; a `BiometricPrompt` result alone, with no key behind it, is not authentication.

```xml
<!-- res/xml/data_extraction_rules.xml -->
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="sharedpref" path="token_keyset_prefs.xml" />
        <exclude domain="file" path="datastore/tokens.preferences_pb" />
    </cloud-backup>
    <device-transfer>
        <exclude domain="sharedpref" path="token_keyset_prefs.xml" />
        <exclude domain="file" path="datastore/tokens.preferences_pb" />
    </device-transfer>
</data-extraction-rules>
```

```kotlin
// core/auth/TokenStore.kt — DataStore holds only ciphertext; the Tink keyset is wrapped by a Keystore key
class TokenStore @Inject constructor(@ApplicationContext private val context: Context) {
    private val store = context.tokenDataStore                    // preferencesDataStore("tokens")
    private val aead: Aead = try { openAead() } catch (e: GeneralSecurityException) { startOver() } catch (e: IOException) { startOver() }

    private fun openAead(): Aead {
        AeadConfig.register()
        return AndroidKeysetManager.Builder()
            .withSharedPref(context, "token_keyset", KEYSET_PREFS)         // the encrypted keyset, not tokens
            .withKeyTemplate(KeyTemplates.get("AES256_GCM"))
            .withMasterKeyUri("android-keystore://$MASTER_KEY")
            .build().keysetHandle
            .getPrimitive(RegistryConfiguration.get(), Aead::class.java)
    }

    // build() throws when the keyset arrived without its Keystore key (a transfer, a restore), or the key was
    // invalidated. Nothing can decrypt it any more: make new keys. The old token then fails to decrypt = logged out.
    private fun startOver(): Aead {
        context.deleteSharedPreferences(KEYSET_PREFS)
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(MASTER_KEY)
        return openAead()
    }

    suspend fun saveRefreshToken(token: String) =
        store.edit { it[REFRESH] = aead.encrypt(token.encodeToByteArray(), AAD) }

    // A decrypt failure (e.g. restored onto a device without the Keystore key) means "logged out", not a crash
    suspend fun refreshToken(): String? = store.data.first()[REFRESH]
        ?.let { runCatching { aead.decrypt(it, AAD).decodeToString() }.getOrNull() }

    suspend fun clear() = store.edit { it.clear() }

    private companion object {
        const val KEYSET_PREFS = "token_keyset_prefs"
        const val MASTER_KEY = "token_store_master"
        val REFRESH = byteArrayPreferencesKey("refresh_token")
        val AAD = "refresh_token".encodeToByteArray()             // binds the ciphertext to its slot
    }
}
```

## 5. Network security

- **HTTPS only:** `network_security_config.xml` with `cleartextTrafficPermitted="false"` in the base config. User CAs go in a `debug-overrides` block (debuggable builds only). Cleartext to a local dev host (e.g. `10.0.2.2`) needs a `domain-config`, which `debug-overrides` can't hold, so it lives in a copy of the file in the `src/debug` source set and never reaches release.
- **No custom `TrustManager`/`HostnameVerifier`** that accepts everything, in any build type.
- **TLS versions and groups come from the platform.** Don't restrict OkHttp's `ConnectionSpec` to TLS 1.2 or to a custom cipher list. The platform provider (Conscrypt, updated through Play system updates) brings TLS 1.3 and, as it adds it, hybrid post-quantum key exchange. Don't bundle a third-party or evaluation-grade PQ TLS provider (`security-topics.md` §11).
- **Certificate pinning** only with a backup pin and a rotation plan (OkHttp `CertificatePinner` or `<pin-set expiration=...>`); a pin without a backup bricks the app on the next certificate change. The rotation plan also has to cover the server moving to a post-quantum (ML-DSA) certificate key.
- **Exported components:** every `<activity>`, `<service>`, `<receiver>`, `<provider>` declares `android:exported` explicitly; only the launcher activity and real deep-link targets are `true`. Deep-link parameters are validated like any untrusted input.
- **WebViews** (avoid when possible): JavaScript off unless needed, no `addJavascriptInterface` on untrusted content, `setAllowFileAccess(false)`, load only allow-listed HTTPS origins.

```xml
<!-- src/main/res/xml/network_security_config.xml — release behaviour -->
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <debug-overrides>
        <trust-anchors><certificates src="user" /></trust-anchors>  <!-- debuggable builds only -->
    </debug-overrides>
</network-security-config>
<!-- Cleartext to the emulator host needs a domain-config, which debug-overrides can't hold: put it in
     src/debug/res/xml/network_security_config.xml, so it never reaches a release build:
     <domain-config cleartextTrafficPermitted="true"><domain>10.0.2.2</domain></domain-config> -->
```
```kotlin
// core/network — pin the public key, with a backup key held offline
val pinner = CertificatePinner.Builder()
    .add("api.example.com", "sha256/<current-spki-hash>")
    .add("api.example.com", "sha256/<backup-spki-hash>")
    .build()
```

## 6. Bluetooth LE

**Permissions.** Android 12+ (API 31): `BLUETOOTH_SCAN` with `android:usesPermissionFlags="neverForLocation"` (when the app doesn't derive location from scans) and `BLUETOOTH_CONNECT`. Android 11 and below: `BLUETOOTH`, `BLUETOOTH_ADMIN` and `ACCESS_FINE_LOCATION`, each declared with `android:maxSdkVersion="30"`; without the first two, scanning and connecting throw a `SecurityException` there. **Beacon apps:** `neverForLocation` may stop the system from delivering some beacon advertisements (iBeacon-style formats are reported to be filtered). Test it with your own beacon's advertisement format. If the beacon is filtered, or the app does derive location from scans, drop the flag and keep the location permission on API 31+, with a prominent disclosure and the Play Data safety declaration. Write the decision and its reason in the README. Request at the moment of use with an explanation screen; handle "denied" and "don't ask again" with a path to Settings.

**Scanning.**
- Filter in the scanner, not in your callback: `ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE_UUID))`.
- Scan only while the screen that needs it is visible (start in `onStart`/a lifecycle-aware collector, stop in `onStop`), with a timeout. Android throttles apps that start scans more than ~5 times in 30 s — debounce restarts.
- Parse advertisement service data defensively: check lengths before reading bytes. **Advertised data is untrusted** — anyone can advertise any UUID. Use it to choose a device, never as proof of anything; proof comes from a challenge-response verified server-side.

**GATT.**
- `connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)` — `autoConnect = false` for user-initiated connections.
- **One GATT operation at a time.** Android silently drops an operation issued while another is pending. Put every operation (discover services, request MTU, write, read, enable notifications) through a single serialized queue that waits for the matching callback before issuing the next.
- **Wrap callbacks as suspend functions with timeouts** (`withTimeoutOrNull(5.seconds) { ... } ?: throw GattException(...)`); a callback that never fires is a normal failure mode. Not `withTimeout`: its exception is a `CancellationException`, which coroutines treat as "cancelled", so the ViewModel's error handling never runs and the screen stays on "Connecting".
- **A timed-out operation ends the connection.** Its callback can still arrive, and Android may still be busy with it, so the next operation would be dropped or would receive the wrong answer. Match every callback to the operation and characteristic that is waiting, and after a timeout close and reconnect.
- **Notifications:** `setCharacteristicNotification(char, true)` **and** write `ENABLE_NOTIFICATION_VALUE` to the CCCD descriptor (`0x2902`); wait for `onDescriptorWrite` before writing the request that triggers the notification.
- Use the API 33+ `writeCharacteristic(char, value, writeType)` / `onCharacteristicChanged(gatt, char, value)` overloads (with the deprecated ones behind a version check) — the old shared `characteristic.value` buffer is racy.
- **Always clean up:** `disconnect()` then `close()` in a `finally`, on every path including timeouts and cancellation. Leaked `BluetoothGatt` objects exhaust the stack's client slots (status 133 on later connects).
- **Status 133 / `GATT_ERROR`:** close, wait briefly, retry with a small bounded backoff (e.g. 3 attempts) — never an unbounded retry loop.
- Callbacks arrive on a binder thread: hop to your own dispatcher before touching state; log each op's start, result and status code at DEBUG (§7).
- Handle Bluetooth being off (`BluetoothAdapter.ACTION_REQUEST_ENABLE` via an `ActivityResult` launcher) and the adapter turning off mid-operation.

```kotlin
// core/ble/GattQueue.kt — one queue per connection; one operation in flight, matched to its own callback
enum class GattOp { DISCOVER, MTU, READ, WRITE, SUBSCRIBE }
class GattEvent(val op: GattOp, val characteristic: UUID?, val status: Int, val value: ByteArray? = null)

class GattQueue {
    private class Pending(val op: GattOp, val characteristic: UUID?) { val done = CompletableDeferred<GattEvent>() }

    private val mutex = Mutex()
    @Volatile private var pending: Pending? = null
    private var abandoned = false                 // guarded by mutex

    suspend fun execute(op: GattOp, characteristic: UUID? = null, start: () -> Boolean): GattEvent = mutex.withLock {
        val name = op.name.lowercase()
        if (abandoned) throw GattException("gatt.$name.connection_abandoned")
        val current = Pending(op, characteristic).also { pending = it }
        var started = false
        try {
            started = start()
            if (!started) throw GattException("gatt.$name.not_started")   // stack busy or disconnected
            val event = withTimeoutOrNull(5.seconds) { current.done.await() } ?: throw GattException("gatt.$name.timeout")
            if (event.status != BluetoothGatt.GATT_SUCCESS) throw GattException("gatt.$name.failed", event.status)
            event
        } finally {
            pending = null
            if (started && !current.done.isCompleted) abandoned = true   // timed out or cancelled: its callback may still come
        }
    }

    // Called from every BluetoothGattCallback method (on the binder thread; just completes the deferred)
    fun complete(event: GattEvent) {
        pending?.takeIf { it.op == event.op && it.characteristic == event.characteristic }?.done?.complete(event)
    }
}

// usage (API 33+ overload; the old one behind a version check)
queue.execute(GattOp.WRITE, char.uuid) {
    gatt.writeCharacteristic(char, challenge, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
        BluetoothStatusCodes.SUCCESS
}

// connection scope — clean up on every path, including timeout and cancellation
val gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
try { /* discover, MTU, enable notifications, write, await notify */ }
finally { gatt.disconnect(); gatt.close() }
```

## 7. Logging

- **Timber**, planted once in `App.onCreate()`: `DebugTree` in debug; in release, either no tree or one that forwards WARN+ to crash reporting **without** message arguments that could hold PII.
- Same event-name style as the backend (`backend-logging.md` §1): `Timber.i("checkin.submit.completed status=%s", status)`, never free text with user data.
- **Never log:** tokens, passwords, reset codes, nonces/signatures, full request/response bodies, precise location, or personal data. The OkHttp logging interceptor is debug-only, at `HEADERS` level at most, with `redactHeader("Authorization")` and `redactHeader("Cookie")`.
- No `println` / `Log.d` scattered through features — Timber only, so release builds can drop it all.

## 8. Config, build types and release

- `buildConfigField`s per build type (`API_BASE_URL` for `debug` and `release`, plus any flavors), exposed through one injected `AppConfig` — never `BuildConfig` read all over the code (same rule as `tooling-and-config.md` §6).
- `debug` uses `applicationIdSuffix = ".debug"` so it installs beside release.
- `release`: R8 on (`isMinifyEnabled = true`, `isShrinkResources = true`) with keep rules for kotlinx.serialization and Retrofit interfaces; `isDebuggable = false`; signing from env/CI secrets.
- `minSdk` decided once and written in the README with its reason (e.g. API 26 for the BLE and Keystore features used); `targetSdk` kept at the Play Store's current requirement.
- Version: `versionName` from the repo's version source of truth, `versionCode` derived from it (`git-and-release.md` §6).

## 9. Testing

| Layer | How |
|---|---|
| ViewModel | JVM unit tests with fakes for repositories, `StandardTestDispatcher` injected, **Turbine** to assert the sequence of `UiState`s |
| Repository / envelope parsing | MockWebServer (OkHttp) returning real envelope JSON, including error envelopes and unknown fields |
| BLE logic | The GATT queue and protocol code behind an interface (`BleTransport`); unit-test the queue ordering, timeouts and cleanup against a fake transport. Real radio behaviour is **not** verifiable in CI — report it as needing a device (`SKILL.md` → Verification) |
| Crypto / protocol | Shared test vectors (the same JSON file the backend and firmware use) asserted in a unit test |
| Compose UI | `createComposeRule()` tests on presentational screens with fixed state: content, empty, loading, error; semantics assertions double as accessibility checks |
| Instrumented | `connectedCheck` for anything needing the framework (Keystore, DataStore encryption), run when an emulator/device is attached |
| Worst-case data | Composables that render user data are tested with the values in `templates/worst-case-data.md`, copied into a test fixtures file. JVM tests assert plurals, initials and formatting. Compose UI tests and `@Preview`s with a `@PreviewParameter` of the worst case also run at `fontScale = 2f`, because Compose clips overflow silently rather than failing |

- Tests live in `src/test/` and `src/androidTest/` mirroring `feature/<name>/` (the Android equivalent of the backend's `tests/<feature>/`).
- MockK for the rare case a fake is impractical; prefer hand-written fakes for repositories.

## 10. UX and accessibility

`frontend-ux.md` applies; the Android specifics:

- **Touch targets ≥ 48 × 48 dp** (`Modifier.minimumInteractiveComponentSize()` is on by default for Material 3 components — don't defeat it).
- Every icon-only button has a `contentDescription`; decorative images use `null`. Group related text with `Modifier.semantics(mergeDescendants = true)`.
- Support font scaling to 200%: `sp` for text, no fixed-height text containers.
- **Dark theme** and dynamic colour via `MaterialTheme` tokens; never hard-coded colours in composables.
- Long-running or radio operations (scan → connect → sign → submit) show **which step** is running and offer cancel; failures say what to do next ("Move closer to the beacon and try again"), not an error code.
- Respect edge-to-edge insets (`WindowInsets.safeDrawing`) — the default from targetSdk 35.
- **Counts and times:** plurals through `pluralStringResource(R.plurals.…, count, count)`, never string concatenation ("1 members"). Relative times switch to an absolute date after 7 days (`frontend-ux.md` §29).
- **Motion follows the same rules as the web and Flutter** (`frontend-ui-interaction.md` §8, `mobile-flutter.md` §11):
  - **Should it animate:** no motion on keyboard-triggered actions or on surfaces seen 100+ times a day. Purpose before decoration.
  - **Curves:** enter and exit on `CubicBezierEasing(0.23f, 1f, 0.32f, 1f)`, movement on screen on `CubicBezierEasing(0.77f, 0f, 0.175f, 1f)`. Both are named once in `core/ui/Motion.kt` alongside the durations, which follow `frontend-ui-interaction.md` §8 (≤ 400 ms).
  - **Exits use the house ease-out too,** not Material 3's accelerating exit curve or `FastOutLinearInEasing`. One motion language across web, Flutter and Android; this is a deliberate difference from Material.
  - **Never from nothing:** `scaleIn` defaults to `initialScale = 0f`, so always pass `initialScale = 0.95f` with a `fadeIn`.
  - **Interruptions:** re-triggering starts from the current value. Use `animate*AsState` and `AnimatedVisibility`, or `Animatable.animateTo`, never `snapTo(start)` before animating. Taps are never ignored while something animates. A released drag hands its velocity to a spring (`animateTo(target, spring(), initialVelocity = velocity)` from `draggable`'s `onDragStopped`).
  - **What to animate:** alpha and transforms, read inside `Modifier.graphicsLayer { … }` so animating skips recomposition. Size changes use `animateContentSize()`, not an animated `height`.
  - **Reduced motion:** Compose's animations follow the system animator duration scale, which "Remove animations" sets to 0. Hand-written frame loops check `ValueAnimator.areAnimatorsEnabled()` and stop.

## 11. OWASP Mobile Top 10 mapping

| ID | Where it's handled |
|---|---|
| M1 Improper Credential Usage | §4 — no secrets in the APK, Keystore-backed storage |
| M2 Inadequate Supply Chain Security | Gradle dependency verification + version catalog (`tooling-and-config.md` §9, `security-web-api.md` A03) |
| M3 Insecure Authentication/Authorization | Server-side auth only; the app's role checks are UI hints (§3, `security-web-api.md` A01/A07) |
| M4 Insufficient Input/Output Validation | Deep links, BLE advertisement and notification payloads, and server responses are parsed defensively (§5, §6) |
| M5 Insecure Communication | §5 — HTTPS only, no trust-all, optional pinning with backup |
| M6 Inadequate Privacy Controls | §4, §7 — no PII in logs/backups/clipboard; `neverForLocation` scans |
| M7 Insufficient Binary Protections | R8 in release, `isDebuggable = false`; server never trusts the client (Play Integrity only if the threat model asks for it) |
| M8 Security Misconfiguration | Explicit `exported`, `allowBackup` off, debug overrides only in debug (§5, §8) |
| M9 Insecure Data Storage | §4 — encrypted DataStore, nothing sensitive in plain prefs, files, or SQLite |
| M10 Insufficient Cryptography | Platform/Tink primitives only (AES-256); no home-made crypto; keys in the Keystore; algorithm-agile server verification (`security-topics.md` §11) |

---

## Flags

- A ViewModel holding a `Context`/`View`, exposing `MutableStateFlow`, or several flows the screen must combine
- A composable calling a repository or API, or a presentational composable taking a ViewModel
- A feature importing another feature's `data/` or `ui/`
- `Dispatchers.IO` hard-coded instead of injected; `GlobalScope`
- Envelope parsing or HTTP status checks outside `core/network`; screens showing raw error codes
- A refresh flow without single-flight, or one that retries forever
- `dataExtractionRules` missing, or without a `<device-transfer>` section; a token store that crashes the app when its keyset can't be decrypted
- Tokens in plain `SharedPreferences`, files, or SQLite; new code on `EncryptedSharedPreferences`; any secret in `BuildConfig`, resources or code
- `cleartextTrafficPermitted="true"` anywhere but the `src/debug` copy of the config; a trust-all `TrustManager`; a pin set with no backup pin
- A `ConnectionSpec` limited to TLS 1.2 or a hand-picked cipher list; a bundled third-party PQ TLS provider
- A component with `exported="true"` that doesn't need it, or one missing `android:exported`
- BLE: issuing a GATT op before the previous callback; no timeout on a GATT call; `withTimeout` around one (a timeout then looks like a cancellation); a callback that completes whatever operation is waiting; another operation on a connection where one timed out; `close()` missing on any path; treating advertisement data as proof; scanning with no filter or no stop; unbounded 133 retries
- `BLUETOOTH_SCAN` without `neverForLocation` when location isn't derived and no beacon-filtering reason is documented; location permission requested on API 31+ for BLE alone
- `Log.*`/`println` in features; logging tokens, nonces, signatures, bodies or PII; the OkHttp logging interceptor in release
- R8 off or `isDebuggable = true` in release; a signing password in the repo
- Icon-only buttons without `contentDescription`; touch targets under 48 dp; hard-coded colours
- `FastOutLinearInEasing` or another accelerating curve on UI; `scaleIn()` without an `initialScale`; easing or durations inline instead of from `core/ui/Motion.kt`; `snapTo` before `animateTo` on something that can be re-triggered; taps ignored while animating; animated values read outside `graphicsLayer { }`; motion on a keyboard action
- Plurals built by concatenation instead of `pluralStringResource`; a composable rendering user data with no worst-case test (§9)
