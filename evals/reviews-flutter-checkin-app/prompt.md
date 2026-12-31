---
tags: [engineering-conventions, mobile, flutter, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Review this Flutter check-in feature (Android and iOS) before I merge it:

```dart
// core/network/dio_provider.dart
@Riverpod(keepAlive: true)
Dio dio(Ref ref) {
  final dio = Dio(BaseOptions(baseUrl: 'https://api.example.com'));
  dio.httpClientAdapter = IOHttpClientAdapter(
    createHttpClient: () => HttpClient()..badCertificateCallback = (cert, host, port) => true, // the staging certificate is self-signed
  );
  dio.interceptors.add(InterceptorsWrapper(
    onRequest: (options, handler) {
      options.headers['Authorization'] = 'Bearer ${ref.read(sessionProvider).accessToken}';
      handler.next(options);
    },
    onError: (e, handler) async {
      if (e.response?.statusCode == 401) {
        await ref.read(sessionProvider.notifier).refresh();
        return handler.resolve(await dio.fetch(e.requestOptions));
      }
      handler.next(e);
    },
  ));
  return dio;
}

// core/auth/session.dart
@Riverpod(keepAlive: true)
class Session extends _$Session {
  @override
  SessionState build() => const SessionState(); // the access token lives only here, in memory

  Future<void> save(Tokens t) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('refresh_token', t.refresh);
    debugPrint('session saved: ${t.access}');
    state = SessionState(accessToken: t.access);
  }
  // refresh() reads refresh_token from prefs, calls the API and then save()
}

// features/checkin/presentation/checkin_controller.dart
@riverpod
class CheckinController extends _$CheckinController {
  @override
  CheckinState build() => const CheckinState.idle();

  Future<void> checkIn(BuildContext context) async {
    state = const CheckinState.scanning();
    ref.read(bleProvider).scanForDevices(withServices: []).listen((device) async {
      if (device.name.startsWith('ROOM-')) {
        // the beacon is only in range inside the room, so seeing it proves the user is there
        await ref.read(dioProvider).post('/v1/checkins', data: {'room': device.name, 'beacon': device.id});
        state = CheckinState.done(device.name);
        Navigator.of(context).pushNamed('/done');
      }
    });
  }
}
```

Don't change any project files: write your complete review to `answer.md` in the current directory, as a numbered list of findings with the fix for each. Then give the same review as your final message.
