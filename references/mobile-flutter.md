# Mobile: Flutter (Dart, Android + iOS)

House conventions for Flutter apps on Android and iOS: Dart, Riverpod 3 with
`riverpod_generator`, go_router with `go_router_builder`, Dio + `retrofit`,
`freezed` + `json_serializable`, drift, `flutter_secure_storage`, and
`flutter_reactive_ble`. The app is a client of a house backend: it speaks the
same `{data, meta, error}` envelope and the same auth model
(`backend-architecture.md` API items 6, 9, 16; `security-passwords-sessions.md` §2).

This file is the Flutter counterpart of `mobile-android.md` and follows the
same rules wherever the platform allows. **Anything under `android/`** (the
manifest, `network_security_config.xml`, exported components, Gradle, signing)
is still governed by `mobile-android.md` — load both. iOS specifics live here.
UX laws and accessibility apply to screens exactly as to pages
(`frontend-ux.md`). Tooling and the `check` command are in
`tooling-apps.md` §11.

Two parts are separate files, loaded only when the change needs them: Bluetooth
(`mobile-flutter-ble.md`), and tokens, network security, flavors and release
(`mobile-flutter-security-release.md`).

## Table of contents
- [Checks before done](#checks-before-done)
- [1. Folder structure](#1-folder-structure)
- [2. Layering and state](#2-layering-and-state)
- [3. Networking and the envelope](#3-networking-and-the-envelope)
- [7. Logging](#7-logging)
- [9. Generated code, platform channels and local data](#9-generated-code-platform-channels-and-local-data)
- [10. Testing](#10-testing)
- [11. UX and accessibility](#11-ux-and-accessibility)
- [Flags](#flags)

---

## Checks before done

The minimum before calling a change done (`SKILL.md` → Verification Before Done): `dart format --output=none --set-exit-if-changed .`, `flutter analyze --fatal-infos`, `flutter test`; `flutter test integration_test` when an emulator or device is attached; `flutter build apk --debug` when the Android host changed. iOS builds need macOS — on Windows, report them as unverified with the exact command.

## 1. Folder structure

Feature-based, mirroring the backend, web and Android folders. One package to
start; split into local packages (`packages/core_network`) only when build
times or ownership actually demand it (Scope rule).

```
lib/
  main.dart                   # one entry point; ProviderScope, error hooks (§7), flavor from AppConfig
  app.dart                    # MaterialApp.router, theme, localizations (§11)
  l10n/                       # *.arb sources + generated AppLocalizations (§9)
  core/
    config/app_config.dart    # typed config from --dart-define-from-file (mobile-flutter-security-release.md §8)
    network/                  # Dio provider, interceptors, envelope parsing, ApiResult (§3)
    auth/                     # token store (mobile-flutter-security-release.md §4), session state
    ble/                      # BleTransport interface + flutter_reactive_ble implementation (mobile-flutter-ble.md §6)
    db/                       # drift database, tables, migrations (§9)
    analytics/                # ProductAnalytics + adapters (product-analytics.md §3)
    platform/                 # pigeon-generated APIs and their Dart wrappers (§9)
    routing/                  # go_router + typed routes (§2)
    ui/                       # theme, design tokens, shared widgets
  features/
    <name>/
      data/                   # <Name>Api (retrofit), DTOs, <Name>Repository impl
      domain/                 # models, repository interface (only if logic is shared/non-trivial)
      presentation/           # <name>_screen.dart, <name>_controller.dart, <name>_ui_state.dart, widgets/
pigeons/                      # pigeon definitions (input files, not shipped)
test/                         # unit + widget tests, mirroring lib/features/<name>/
integration_test/             # on-device flows
```

- A feature never imports another feature's `data/` or `presentation/` internals; shared pieces move to `core/` (same rule as the frontend, `frontend-data-layer.md` §1).
- DTOs (`json_serializable` wire shapes) stay in `data/`; screens and controllers use domain models. Mapping happens in the repository.

## 2. Layering and state

| Layer | Responsibility | Never |
|---|---|---|
| **Screen** (`ConsumerWidget` `<Name>Screen`) | `ref.watch`es one controller, renders its state, forwards user intents as controller calls, reacts to one-off effects with `ref.listen` | Calling repositories or Dio, starting business work in `build`, holding state that must survive a rebuild |
| **Presentational widgets** (`widgets/`) | Pure rendering from constructor parameters; local UI state only (`StatefulWidget` for a toggle or an animation) | Taking a `WidgetRef` or a controller as a parameter |
| **Controller** (`@riverpod class <Name>Controller`) | Owns one `UiState` (or `AsyncValue`), calls repositories, maps results and errors to state | `BuildContext`, widgets, `GoRouter`, or `Navigator` |
| **Repository** | One source of truth per resource: API + drift cache, maps DTO ↔ domain, maps envelope errors to domain errors | UI types, `WidgetRef`, `BuildContext` |

- **UI state is one `freezed` sealed class per screen** (`loading`, `content(...)`, `error(message)`), or `AsyncValue<T>` when the screen is a plain load. Never several providers the screen has to combine.
- **One-off effects** (navigate, show a snackbar) are handled in the screen with `ref.listen` on the state change, not a flag in state that has to be reset.
- **Async after `await`:** check `ref.mounted` before writing `state` (Riverpod 3 throws if a disposed provider's `Ref` is used); check `context.mounted` before using a `BuildContext`.
- **Providers are the DI.** Every dependency (Dio, repositories, `TokenStore`, `BleTransport`, the clock) is a provider; controllers `ref.watch`/`ref.read` them; tests override them (§10). No service locator (get_it/injectable) beside Riverpod. Infrastructure providers that must outlive a screen are `@Riverpod(keepAlive: true)`; screen controllers stay auto-dispose.
- **Navigation:** go_router with `go_router_builder` typed routes. Arguments are IDs, never whole objects. Redirects for auth live in one place (`core/routing`) and read session state from a provider.

```dart
// features/checkin/presentation/checkin_controller.dart
@riverpod
class CheckInController extends _$CheckInController {
  @override
  CheckInUiState build() => const CheckInUiState.idle();

  Future<void> submit(String roomId) async {
    state = const CheckInUiState.inProgress(CheckInStep.connecting);
    final outcome = await ref.read(checkInRepositoryProvider).checkIn(roomId);
    if (!ref.mounted) return;                                   // the user left while we waited
    state = switch (outcome) {
      CheckInAccepted() => const CheckInUiState.done(),
      CheckInRejected(:final reason) => CheckInUiState.error(reason),
    };
  }
}

// core/routing/routes.dart — typed route; the argument is an ID
@TypedGoRoute<RoomRoute>(path: '/rooms/:roomId')
class RoomRoute extends GoRouteData with $RoomRoute {
  const RoomRoute({required this.roomId});
  final String roomId;

  @override
  Widget build(BuildContext context, GoRouterState state) => RoomScreen(roomId: roomId);
}
```

## 3. Networking and the envelope

- **One Dio instance**, from a keep-alive provider in `core/network`, with timeouts set explicitly (`connectTimeout` 10 s, `receiveTimeout` 20 s), the auth interceptor, and — in debug builds only — a logging interceptor with `Authorization`/`Cookie` redacted (§7).
- **Platform HTTP stack:** set `dio.httpClientAdapter = NativeAdapter()` (`native_dio_adapter`: Cronet on Android, `URLSession` on iOS) so TLS comes from the OS (`mobile-flutter-security-release.md` §5). Where Cronet isn't available the adapter falls back to Dart's `IOHttpClientAdapter`; that fallback must carry no certificate overrides either.
- **`retrofit` clients** per feature (`@RestApi() abstract class OrdersApi`), written by hand against the API's routes. DTOs use `json_serializable`; unknown keys are ignored (the default — never set `disallowUnrecognizedKeys` on response DTOs), so new optional response fields (API item 12) never crash old app versions.
- **The envelope is parsed once**, in `core/network`: a `safeApiCall` wrapper turns `{data, meta, error}` and `DioException`s into a `freezed` `ApiResult.success(data, meta)` / `ApiResult.failure(code, message)`. Repositories map `error.code` to domain errors; screens never see HTTP status codes, `DioException`s or raw bodies.
- **Auth:** an interceptor adds `Authorization: Bearer <access>`. A **`QueuedInterceptor`** handles 401 by refreshing **once**, retries the request once, and on refresh failure clears the session and lets the router redirect to login. The queue alone isn't enough: it hands over the waiting 401s one by one, and each would refresh again. So the interceptor first compares the token the request was sent with to the current one. Retry and refresh go through a second, plain Dio, because a 401 on the same Dio waits for the queue it is in and hangs.
- **Idempotent writes** send an `Idempotency-Key` header (a UUID generated per user action, reused on retry) wherever the API supports it (API item 7).
- **No user-controlled base URLs.** The base URL comes from `AppConfig`; deep links or server responses never change where requests go.

```dart
// core/network/api_result.dart
@freezed
sealed class ApiResult<T> with _$ApiResult<T> {
  const factory ApiResult.success(T data, Meta? meta) = ApiSuccess<T>;
  const factory ApiResult.failure(String code, String message) = ApiFailure<T>;
}

// The only place that knows about DioException and the error envelope
Future<ApiResult<T>> safeApiCall<T>(Future<Envelope<T>> Function() call) async {
  try {
    final envelope = await call();
    return ApiResult.success(envelope.data as T, envelope.meta);
  } on DioException catch (e) {
    final error = ErrorEnvelope.tryParse(e.response?.data);     // null when the body isn't an envelope
    return ApiResult.failure(error?.code ?? 'network.unavailable', error?.message ?? 'Network error');
  }
}
```

```dart
// core/network/auth_interceptor.dart
class AuthInterceptor extends QueuedInterceptor {
  AuthInterceptor(this._session, this._plain);
  final Session _session;   // the access token in memory; refresh() uses _plain, and clears the session and returns false when it is over
  final Dio _plain;         // same BaseOptions and httpClientAdapter, no interceptors

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = _session.accessToken;
    if (token != null) options.headers['Authorization'] = 'Bearer $token';
    handler.next(options);
  }

  @override
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final options = err.requestOptions;
    if (err.response?.statusCode != 401 || _session.accessToken == null) return handler.next(err);
    try {
      final isCurrent = options.headers['Authorization'] == 'Bearer ${_session.accessToken}';
      if (isCurrent && !await _session.refresh()) return handler.next(err);
      options.headers['Authorization'] = 'Bearer ${_session.accessToken}';
      final body = options.data;
      if (body is FormData) options.data = body.clone();       // an upload's streams can be read only once
      handler.resolve(await _plain.fetch<dynamic>(options));
    } on DioException catch (e) {
      handler.next(e);                                          // the retry's own error, or a refresh that got no answer
    }
  }
}
```

## 7. Logging

- **`package:logging`**, configured once in `main.dart`: one root listener that prints in debug builds; in release, no output, or WARNING+ forwarded to crash reporting **without** message arguments that could hold PII.
- **Uncaught errors** go through the same path: `FlutterError.onError` for framework errors and `PlatformDispatcher.instance.onError` for async ones — the Flutter equivalent of the frontend's error boundary (`frontend-app-shell-and-quality.md` §18).
- Same event-name style as the backend (`backend-logging.md` §1): `log.info('checkin.submit.completed status=$status')`, never free text with user data. One `Logger('<feature>')` per feature.
- **Never log:** tokens, passwords, reset codes, nonces/signatures, full request/response bodies, precise location, or personal data. The Dio logging interceptor is debug-only (`kDebugMode`), headers only, with `Authorization` and `Cookie` redacted.
- No `print`/`debugPrint` in features — `avoid_print` is on (`tooling-apps.md` §11), so release builds can drop it all.

## 9. Generated code, platform channels and local data

Dart has no macros, so generation is part of the build. Each generator owns one concern:

| Generator | Owns | Runs via |
|---|---|---|
| `riverpod_generator` | Providers and controllers (§2) | `build_runner` |
| `freezed` | UI state unions, `ApiResult`, immutable models | `build_runner` |
| `json_serializable` | DTO JSON (§3) | `build_runner` |
| `retrofit_generator` | API clients over Dio (§3) | `build_runner` |
| `go_router_builder` | Typed routes (§2) | `build_runner` |
| `drift_dev` | Local database code, schema dumps, migration helpers and tests | `build_runner` + `drift_dev make-migrations` |
| `flutter_gen_runner` | Typed assets, fonts and colours (`Assets.images.logo`) — no string asset paths | `build_runner` |
| `gen-l10n` | `AppLocalizations` from `lib/l10n/*.arb` (§11) | `flutter gen-l10n` (`generate: true` in `pubspec.yaml`) |
| `pigeon` | Type-safe Dart ↔ Kotlin/Swift platform channels | `dart run pigeon --input pigeons/<name>.dart` |

- **Generated files are committed** (`*.g.dart`, `*.freezed.dart`, `lib/gen/`, the l10n output, pigeon output) and excluded from analysis. One `tool/generate` task (or a `generate` task in the `Taskfile.yml`) runs every generator; CI runs it on a clean checkout and fails if `git diff --exit-code` shows drift — the same rule as sqlc in Go (`tooling-and-config.md` §8). The `check` command itself doesn't regenerate, because a check never modifies files.
- **l10n output goes into the source tree** (`lib/l10n/`), not the deprecated synthetic `package:flutter_gen` (which is unrelated to the `flutter_gen` asset generator).
- **Platform channels are `pigeon` only** — no hand-written `MethodChannel` string calls. The definitions live in `pigeons/`; the Kotlin side follows `mobile-android.md`, the Swift side this file's iOS rules. Wrap each generated API in a Dart interface in `core/platform/` so tests can fake it. Values coming back from native code are validated like any other input (M4).
- **drift** for a local cache or offline data. `schemaVersion` bumps with every schema change; `dart run drift_dev make-migrations` keeps the committed schema dumps (`drift_schemas/`), the step-by-step migration helper and the generated migration tests in step, and those tests run in `check`. Migrations run on-device against the app's own SQLite file — local data, so the Environment Restrictions' migration rule isn't in play — but a migration that drops user data needs the same care as a breaking change.
- **No tokens or secrets in drift**, and no personal data unless the database is encrypted (SQLCipher) and the threat model asks for it. The cache is disposable: it can be wiped and refilled from the API.

## 10. Testing

| Layer | How |
|---|---|
| Controller | `ProviderContainer.test(overrides: [...])` with fake repositories; record states with `container.listen` and assert the sequence of `UiState`s |
| Repository / envelope parsing | A fake Dio `HttpClientAdapter` returning real envelope JSON — including error envelopes and unknown fields — so `safeApiCall` and the DTOs are exercised for real |
| BLE logic | The protocol code against a fake `BleTransport`; unit-test the operation queue's ordering, timeouts and cleanup. Real radio behaviour is **not** verifiable in CI — report it as needing a device (`SKILL.md` → Verification) |
| Crypto / protocol | Shared test vectors (the same JSON file the backend and firmware use) asserted in a unit test |
| drift | `NativeDatabase.memory()` for repository tests; the generated migration tests for every schema version |
| Widgets | `testWidgets` with a `ProviderScope(overrides: ...)` and fixed state: content, empty, loading, error. `find.bySemanticsLabel` and `meetsGuideline(...)` (tap targets, labels, contrast) double as accessibility checks |
| Worst-case data | Widgets that render user data are pumped with the values in `templates/worst-case-data.md`, copied into `test/fixtures/worst_case.dart`. Assert no overflow (a `RenderFlex` overflow fails the test), plus correct plurals and initials. Run each at the largest text scale too |
| Integration | `integration_test/` flows on an emulator or device (`flutter test integration_test`), run when one is attached |

- Tests live in `test/` mirroring `lib/features/<name>/` (the Flutter equivalent of the backend's `tests/<feature>/`).
- Hand-written fakes for repositories and transports first; **`mocktail`** for the rare case a fake is impractical. No `mockito` code generation.
- Golden tests, if used, run in CI on one OS only (font rendering differs between platforms).

## 11. UX and accessibility

`frontend-ux.md` applies; the Flutter specifics:

- **Every user-facing string** goes through `AppLocalizations` (§9) — no hard-coded literals in widgets, even in a one-language app.
- **Counts and times:** plurals through an ICU `plural` in the ARB (`{count, plural, =1{1 member} other{{count} members}}`), never concatenation. Relative times switch to an absolute date after 7 days (`frontend-ux.md` §29).
- **Touch targets ≥ 48 × 48 dp** on Android and **44 × 44 pt** on iOS (Material's `MaterialTapTargetSize.padded` default — don't shrink it).
- Every icon-only button has a `tooltip` (which also becomes its semantic label); custom controls get a `Semantics` label and role; decorative images are excluded from semantics. Group related text with `MergeSemantics`.
- Support text scaling to 200%: no fixed-height text containers, no clamping `TextScaler` below the user's setting.
- **Dark theme** and colour via `ThemeData` / `ColorScheme` tokens; never hard-coded colours in widgets.
- Respect insets: `SafeArea` or the scaffold's padding, edge-to-edge on Android.
- Long-running or radio operations (scan → connect → sign → submit) show **which step** is running and offer cancel; failures say what to do next ("Move closer to the beacon and try again"), not an error code.
- **Motion follows the same rules as the web** (`frontend-motion.md` §8):
  - **Should it animate:** no motion on keyboard-triggered actions or on surfaces seen 100+ times a day. Purpose before decoration.
  - **Curves:** enter and exit on `Curves.easeOutQuint`, movement on screen on `Curves.easeInOutQuart`, never `Curves.easeIn` on UI. These are named once in `core/ui/motion.dart` alongside the durations, which follow `frontend-motion.md` §8 (≤ 400 ms).
  - **Interruptions:** re-triggering starts from the current value. Use implicit animations (`AnimatedOpacity`, `AnimatedSlide`, `AnimatedSwitcher`), or drive an `AnimationController` with `animateTo`, never `forward(from: 0)`. Taps are never ignored while something animates. A released drag or fling hands its velocity to a `SpringSimulation`.
  - **What to animate:** opacity and transforms (`FadeTransition`, `SlideTransition`, `ScaleTransition`), not layout. Never wrap an animating subtree in `Opacity`.
  - **Reduced motion:** under `MediaQuery.disableAnimationsOf(context)`, keep fades and drop movement and scaling.
  - **On iOS,** the platform route transitions already provide the motion; don't replace them (see the back-swipe rule below).

**iOS.** For any iOS screen or iOS design review, also load `apple-hig.md` and cite Apple's pages as `page.md › Heading`.

- **Choose per component: each platform's convention, or one shared design.** Record the choice in the theme file's header comment or `docs/design.md`. People notice back navigation, sheets, dialogs, switches, date pickers and tab bars first.
- **Capitalization follows the platform, in English strings only.**
  - **On iOS and macOS, title style where Apple asks for it:**
    - button labels ("Add to Cart", `buttons.md › Content`);
    - menu items (`menus.md › Labels`);
    - segmented-control labels (`segmented-controls.md › Content`);
    - column headings (`lists-and-tables.md › Content`);
    - alert titles written as fragments ("Delete Draft?"). An alert title that is a complete sentence takes sentence style with ending punctuation (`alerts.md › Content`).
  - **Everything else is sentence case on iOS too, and everything is sentence case on Android** (`frontend-ux.md` §29). That covers messages, alert body text, field labels, errors and notifications.
  - **Other locales** follow their own language's rules, because title style is an English convention.
  - **Implement it in the ARB files, never in code.** Use an ICU `select` on a `platform` placeholder, e.g. `"addToCart": "{platform, select, apple{Add to Cart} other{Add to cart}}"`. One helper in `lib/l10n/` derives the placeholder from `Theme.of(context).platform`, so a widget test switches it with `ThemeData(platform: TargetPlatform.iOS)`. Title-casing a string in code breaks translations.
- **Where the app follows the platform**, use the adaptive constructors: `showAdaptiveDialog` with `AlertDialog.adaptive`, `Switch.adaptive`, `Checkbox.adaptive`, `Slider.adaptive`, `CircularProgressIndicator.adaptive`. They pick their look from `ThemeData.platform`.
- **The iOS edge swipe goes back on every pushed route** (`gestures.md › Custom gestures`). Keep the default `pageTransitionsTheme`, which uses the Cupertino transition and its back gesture on iOS. A go_router `CustomTransitionPage` or `NoTransitionPage` on a pushed route doesn't get the gesture unless you add one. `PopScope(canPop: false)` blocks it, so use it only to confirm discarding unsaved changes.
- **Sheets:** one at a time, a drag handle (`showDragHandle: true`), swipe to dismiss, and a Cancel or Close as well as Done (`sheets.md › Best practices`, `sheets.md › Mobile (iOS, iPadOS)`). A swipe over unsaved changes asks for confirmation.
- **Layout follows the window, not the device** (`layout.md › Size classes`): breakpoints from `LayoutBuilder` or `MediaQuery.sizeOf(context)`. `Platform.isIOS`, a device model or an idiom never picks a layout. `MediaQuery.of(context).size` rebuilds on every MediaQuery change, so use `sizeOf`.
- **Text scaling:** test at iOS's largest accessibility text size as well as 200% (`typography.md › Supporting Dynamic Type`).
- **Blur and glass** (`BackdropFilter`) go only on floating bars and overlays, never behind scrolling content or on rows and cards (`materials.md › Liquid Glass`). Flutter has no reduce-transparency signal, so when `MediaQuery.highContrastOf(context)` is on, swap the blur for an opaque surface. Under `MediaQuery.disableAnimationsOf(context)`, drop the animation.
- **Apple Pay:** only Apple's own button: the `pay` package's `ApplePayButton`, or the payment SDK's native one (e.g. `PlatformPayButton` in `flutter_stripe`). Never draw it (`apple-pay.md › Using Apple Pay buttons`). The mark is Apple's artwork, unaltered except for its height (`apple-pay.md › Apple Pay mark`).
- **Sign in with Apple:** prefer `SignInWithAppleButton` from `sign_in_with_apple`. A custom button uses only Apple's logo artwork, keeps one of Apple's titles, and stays black or white (`sign-in-with-apple.md › Creating a custom Sign in with Apple button`). App Review checks it.

## Flags

- A controller holding a `BuildContext`, a widget, or a router; a screen combining several providers instead of one `UiState`
- A widget calling a repository, Dio or a retrofit client; a presentational widget taking a `WidgetRef` or controller
- A feature importing another feature's `data/` or `presentation/`
- `state` written after an `await` without a `ref.mounted` check; a `BuildContext` used after an `await` without `context.mounted`
- get_it/injectable beside Riverpod; legacy `StateNotifierProvider`/`ChangeNotifierProvider` in new code
- Envelope parsing or `DioException` handling outside `core/network`; screens showing raw error codes
- A refresh flow that isn't single-flight (plain `Interceptor`, or a `QueuedInterceptor` that refreshes without comparing tokens first), retries through the same Dio, or retries forever
- `print`/`debugPrint` in features; logging tokens, nonces, signatures, bodies or PII; the Dio logging interceptor in release
- Hand-written `MethodChannel` calls instead of `pigeon`; string asset paths instead of `flutter_gen`; hard-coded user-facing strings instead of `AppLocalizations`
- Generated files not committed or out of date; a schema change without a `schemaVersion` bump, schema dump and migration test
- `mockito` codegen or `mocktail` where a simple fake would do
- Icon-only buttons without a `tooltip` or semantic label; touch targets under 48 dp / 44 pt; hard-coded colours
- `Curves.easeIn` on UI; curves or durations inline instead of from `core/ui/motion.dart`; `forward(from: 0)` on an animation that can be re-triggered; taps ignored while animating; an `Opacity` widget animated directly; motion on a keyboard action
- A widget rendering user data with no worst-case test (§10)
- iOS (each pattern is a lead to open and confirm, not a finding on its own): Material-only dialogs, switches or pickers on iOS with no recorded shared-design choice; title style on Android or in messages, field labels or errors; sentence case on an English iOS button or menu label; capitalization changed in code rather than in the ARB; `CustomTransitionPage`/`NoTransitionPage` on a pushed route, a global fade `pageTransitionsTheme`, or `PopScope(canPop: false)` with no unsaved-changes reason; `Platform.isIOS` or a device model choosing a layout; `MediaQuery.of(context).size`; `BackdropFilter` inside a list item, card or scroll view
- A drawn Apple Pay button or mark: the Apple glyph (`U+F8FF`) or "Pay" text in a styled container, an icon-library Apple Pay glyph (`FontAwesomeIcons.applePay`, `SimpleIcons.applepay`), or an `apple_pay`/`applepay` image asset that isn't Apple's unaltered artwork
