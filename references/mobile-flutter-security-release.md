# Mobile: Flutter Security, Config & Release

Load with `mobile-flutter.md` when the change touches tokens or secrets, TLS or network config,
flavors, signing or a release build, and for any security review of the app.

## Table of contents
- [4. Tokens and secret storage](#4-tokens-and-secret-storage)
- [5. Network security](#5-network-security)
- [8. Config, flavors and release](#8-config-flavors-and-release)
- [12. OWASP Mobile Top 10 mapping](#12-owasp-mobile-top-10-mapping)
- [Flags](#flags)

---

## 4. Tokens and secret storage

- **Tokens** (access + refresh) live in a `TokenStore` backed by **`flutter_secure_storage`**: on Android, AES-GCM data encrypted with a key wrapped by the Android Keystore (the package default since v10 — the `encryptedSharedPreferences` option is deprecated in v10 and removed in v11, so don't use it); on iOS, the Keychain with `KeychainAccessibility.first_unlock_this_device` and `synchronizable: false`, so tokens never sync to iCloud or restore onto another device.
- **Never** `shared_preferences`, drift, a plain file, or a Riverpod `keepAlive` state persisted to disk for tokens.
- **Access tokens may be held in memory**; only the refresh token needs to persist. Clear both on logout, on refresh failure, and when the server revokes the session.
- **Device-bound keys** (when the app must prove it's the same device) are generated in the Keystore / Secure Enclave on the native side, behind a `pigeon` API (`mobile-flutter.md` §9), and never exported. The same EC/RSA caveats and the algorithm allow-list as `mobile-android.md` §4 apply (`security-post-quantum.md` §11).
- **Nothing secret ships in the app** — not in `--dart-define`, assets, `.env` files bundled as assets, or code. `--obfuscate` is not protection; a Flutter binary can be unpacked like an APK (`security-errors-logging.md` §8).
- **Backups:** on Android, follow `mobile-android.md` §4: `allowBackup="false"` **and** `dataExtractionRules` that exclude the plugin's preference files under both `<cloud-backup>` and `<device-transfer>` (read their names from `shared_prefs/` on a debug build). Ciphertext that arrives without its key can't be decrypted, which `TokenStore` below treats as logged out. On iOS, the `ThisDeviceOnly` accessibility keeps Keychain items out of backups that restore elsewhere.
- **No sensitive data in** logs, the clipboard, notifications, or screenshots: on screens showing credentials or reset codes, set `FLAG_SECURE` on Android and cover the content when the app goes `inactive` on iOS (the app-switcher snapshot), via a small `pigeon` API or a vetted plugin.
- **Biometric unlock** (if used) gates a Keystore/Keychain key that requires user authentication. A `local_auth` `authenticate()` result alone, with no key behind it, is not authentication.

```dart
// core/auth/token_store.dart — the platform keystores hold the keys; a read failure means "logged out"
class TokenStore {
  TokenStore(this._storage);
  final FlutterSecureStorage _storage;
  static const _refreshKey = 'refresh_token';

  static const storage = FlutterSecureStorage(
    aOptions: AndroidOptions(),                                  // default: Keystore-wrapped AES-GCM
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
      synchronizable: false,
    ),
  );

  Future<void> saveRefreshToken(String token) => _storage.write(key: _refreshKey, value: token);

  Future<String?> refreshToken() async {
    try {
      return await _storage.read(key: _refreshKey);
    } on PlatformException {
      await clear();                                             // e.g. restored without the Keystore key
      return null;
    }
  }

  Future<void> clear() => _storage.deleteAll();
}

@Riverpod(keepAlive: true)
TokenStore tokenStore(Ref ref) => TokenStore(TokenStore.storage);
```

## 5. Network security

- **Android host:** `network_security_config.xml`, cleartext, user CAs and exported components follow `mobile-android.md` §5 exactly — the files live under `android/app/src/`.
- **iOS ATS:** no `NSAllowsArbitraryLoads` in any build. Cleartext to a local dev host is an `NSExceptionDomains` entry for that host in the **Debug** configuration only (a separate `Info-Debug.plist` or an `xcconfig`-driven value), so it never reaches a release build.
- **No certificate overrides:** no `badCertificateCallback` that returns `true`, no global `HttpOverrides` that accepts everything, in any build.
- **TLS versions and groups come from the platform.** With `native_dio_adapter` (`mobile-flutter.md` §3), Cronet and `URLSession` bring TLS 1.3 and, as the OS adds it, hybrid post-quantum key exchange. Don't restrict TLS versions or cipher suites in code, and don't bundle a third-party or evaluation-grade PQ TLS library (`security-post-quantum.md` §11).
- **Certificate pinning** is the exception, not the default — only with a backup pin and a rotation plan that also covers the server moving to a post-quantum (ML-DSA) certificate key. Pin in the layer that actually makes the connection (with the native adapter, the platform's own mechanism: `<pin-set>` on Android, `NSPinnedDomains` on iOS), and prove on a device that a wrong pin fails before shipping.
- **Deep links** (App Links with `autoVerify`, iOS Universal Links via associated domains) go through go_router; every parameter is validated like any untrusted input, and a link never carries a token or changes the API base URL.
- **WebViews** (`webview_flutter`, avoid when possible): JavaScript off unless needed; a `NavigationDelegate` that allows only allow-listed HTTPS origins; no `JavaScriptChannel` exposed to untrusted content.
- **iOS privacy manifest:** `PrivacyInfo.xcprivacy` declares the required-reason APIs and collected data the app (and its plugins) use; keep it in step with the analytics tracking plan (`product-analytics.md`).

## 8. Config, flavors and release

- **Config** comes from `--dart-define-from-file=config/<env>.json` (`dev`, `prod`; non-secret values only: `API_BASE_URL`, `ENVIRONMENT`, feature flags), read **once** into an `AppConfig` provider with `String.fromEnvironment` — never read all over the code (same rule as `tooling-and-config.md` §6). The JSON files are committed because nothing in them is secret.
- **Flavors** `dev` and `prod` per platform (Android product flavors, iOS schemes + build configurations), so dev installs beside release (`applicationIdSuffix` per `mobile-android.md` §8; a different bundle ID suffix on iOS).
- **Release:** `flutter build appbundle` / `flutter build ipa` with `--obfuscate --split-debug-info=build/symbols`; keep the symbol files for crash symbolication as CI artifacts, never in the repo. Android R8 and signing follow `mobile-android.md` §8 (signing from env/CI secrets, no committed `key.properties`); iOS signing from CI, no certificates or profiles in the repo.
- **Minimum versions** (`minSdk`, iOS deployment target) decided once and written in the README with their reason.
- **Version:** `version: x.y.z+build` in `pubspec.yaml`, derived from the repo's version source of truth, with the build number derived from it (`git-and-release.md` §6) — Flutter passes it on as Android's `versionCode` and iOS's `CFBundleVersion`.

## 12. OWASP Mobile Top 10 mapping

| ID | Where it's handled |
|---|---|
| M1 Improper Credential Usage | §4 — nothing secret in `--dart-define`, assets or code; platform keystores for tokens |
| M2 Inadequate Supply Chain Security | `pubspec.lock` committed, frozen installs, licence and maintenance check on new packages (`mobile-flutter-ble.md` §6), Gradle verification for the Android host (`tooling-apps.md` §11, `security-supply-chain.md` A03) |
| M3 Insecure Authentication/Authorization | Server-side auth only; the app's role checks and route redirects are UI hints (`mobile-flutter.md` §2–3, `security-web-api.md` A01, `security-auth-crypto.md` A07) |
| M4 Insufficient Input/Output Validation | Deep links, BLE advertisements and notifications, platform-channel results and server responses are parsed defensively (§5, `mobile-flutter-ble.md` §6, `mobile-flutter.md` §9) |
| M5 Insecure Communication | §5 — HTTPS only on both platforms, no certificate overrides, platform TLS, optional pinning with backup |
| M6 Inadequate Privacy Controls | §4, `mobile-flutter.md` §7 — no PII in logs, backups or the clipboard; iOS privacy manifest; `neverForLocation` per `mobile-android-ble.md` §6 |
| M7 Insufficient Binary Protections | `--obfuscate` and R8 in release, symbols kept out of the repo; the server never trusts the client |
| M8 Security Misconfiguration | ATS without arbitrary loads, debug-only exceptions, Android host per `mobile-android.md` §5 and §8 |
| M9 Insecure Data Storage | §4, `mobile-flutter.md` §9 — secure storage for tokens, nothing sensitive in `shared_preferences`, files or an unencrypted drift database |
| M10 Insufficient Cryptography | Platform keystores and vetted primitives only; no home-made crypto; algorithm-agile server verification (`security-post-quantum.md` §11) |

## Flags

- Tokens in `shared_preferences`, drift, files or persisted state; the `encryptedSharedPreferences` option; iOS Keychain items that sync or aren't `ThisDeviceOnly`; any secret in `--dart-define`, assets or code
- A `badCertificateCallback` returning `true`, a global `HttpOverrides`, `NSAllowsArbitraryLoads`, or an ATS exception outside the Debug configuration; a pin set with no backup pin
- TLS versions or cipher suites restricted in code; a bundled third-party PQ TLS library
- `--obfuscate` off in release builds, symbol files committed, or a signing password or key in the repo
