# Mobile: Flutter Bluetooth LE

Load with `mobile-flutter.md` for any scan, connection or characteristic code. The device side is in
`firmware-esp-idf.md` §5 and §9.

## Table of contents
- [6. Bluetooth LE](#6-bluetooth-le)
- [Flags](#flags)

---

## 6. Bluetooth LE

**Package:** `flutter_reactive_ble` (BSD-3). Don't adopt `flutter_blue_plus` 2.x without a recorded licence decision: since 2.0 its licence requires a paid commercial licence for for-profit use. Everything BLE sits behind a `BleTransport` interface in `core/ble`, so the protocol code is testable (`mobile-flutter.md` §10) and the package can be swapped.

**Permissions.**
- **Android:** the manifest rules of `mobile-android-ble.md` §6 apply unchanged (`BLUETOOTH_SCAN` with or without `neverForLocation` per the beacon caveat, `BLUETOOTH_CONNECT`, and `BLUETOOTH`, `BLUETOOTH_ADMIN` and location with `maxSdkVersion="30"`), declared in `android/app/src/main/AndroidManifest.xml`.
- **iOS:** `NSBluetoothAlwaysUsageDescription` in `Info.plist`, worded for the user ("Used to find the room beacon when you check in"). Add the `bluetooth-central` background mode only if the app really scans in the background — and then the scan must filter by service UUID.
- Request at the moment of use (`permission_handler`) with an explanation screen; handle "denied" and "permanently denied" with a path to Settings (`openAppSettings()`). Watch `statusStream` and handle Bluetooth being off or unauthorized.

**Scanning.**
- Filter in the scanner: `scanForDevices(withServices: [serviceUuid])`. The scan is a stream — cancel its subscription when the screen that needs it is disposed, and after a timeout. Android's ~5-starts-per-30-s throttle still applies; debounce restarts.
- **Advertised data is untrusted** — anyone can advertise any UUID. Parse service data defensively (check lengths before reading bytes); use it to choose a device, never as proof of anything. Proof comes from a challenge-response verified server-side.
- **The iOS device ID is not a MAC address.** It's a per-app UUID that differs between phones; never send it to the server as a beacon identity. Identify beacons by what they advertise and prove it by challenge-response.

**GATT.**
- **One operation at a time, each with a timeout.** Route every operation (discover, MTU, read, write, subscribe) through one serialized queue in the transport; a callback that never completes is a normal failure mode. `Future.timeout` stops the waiting, not the operation: the platform is still busy with it, so a timeout drops the connection and fails what is queued behind it.
- **Connecting is a stream subscription.** `connectToDevice(id: ..., connectionTimeout: ...)` returns a stream of connection states; **cancelling that subscription is the disconnect.** Cancel it in a `finally`, on every path including timeouts, errors and the screen being disposed. A forgotten subscription leaks the connection (and, on Android, a GATT client slot — status 133 on later connects).
- **Notifications:** `subscribeToCharacteristic(...)` before writing the request that triggers the notification; cancel the subscription with the connection.
- Android status 133 / `GATT_ERROR`: a small bounded retry with backoff (e.g. 3 attempts), never an unbounded loop (`mobile-android-ble.md` §6).
- Log each operation's start, result and error code at FINE/DEBUG (`mobile-flutter.md` §7).

```dart
// core/ble/reactive_ble_transport.dart — one op in flight, each with a timeout; the connection is a subscription
class ReactiveBleTransport implements BleTransport {
  ReactiveBleTransport(this._ble);
  final FlutterReactiveBle _ble;
  StreamSubscription<ConnectionStateUpdate>? _connection;
  Future<void> _tail = Future.value();                          // serializes operations

  Future<T> _op<T>(String name, Future<T> Function() run) {
    final connection = _connection;                             // an op queued before a reconnect must not run after it
    final result = _tail.then((_) async {
      if (connection == null || !identical(connection, _connection)) throw BleException('ble.$name.not_connected');
      try {
        return await run().timeout(const Duration(seconds: 5));
      } on TimeoutException {
        await disconnect();                                     // the platform is still busy with it
        throw BleException('ble.$name.timeout');
      }
    });
    _tail = result.then((_) {}, onError: (_) {});               // the queue survives a failed op
    return result;
  }

  @override
  Future<void> connect(String deviceId) {
    final connected = Completer<void>();
    _connection = _ble
        .connectToDevice(id: deviceId, connectionTimeout: const Duration(seconds: 10))
        .listen((u) {
      if (u.connectionState == DeviceConnectionState.connected && !connected.isCompleted) connected.complete();
    }, onError: (Object e) {
      if (!connected.isCompleted) connected.completeError(BleException('ble.connect.failed'));
    });
    return connected.future.timeout(const Duration(seconds: 12));
  }

  @override
  Future<void> write(QualifiedCharacteristic c, List<int> value) =>
      _op('write', () => _ble.writeCharacteristicWithResponse(c, value: value));

  @override
  Future<void> disconnect() async {
    final connection = _connection;
    _connection = null;                                         // first, so queued ops fail instead of running
    await connection?.cancel();                                 // cancelling IS the disconnect
  }
}

// usage — clean up on every path, including timeout and the screen going away
try {
  await transport.connect(deviceId);
  /* MTU, subscribe, write challenge, await notification */
} finally {
  await transport.disconnect();
}
```

## Flags

- BLE: an operation issued before the previous one completed; no timeout on a BLE call; the connection kept after one timed out; a connection subscription not cancelled on every path; treating advertisement data or the iOS device ID as proof or identity; scanning with no service filter or no stop; unbounded 133 retries; `flutter_blue_plus` 2.x with no recorded licence decision
