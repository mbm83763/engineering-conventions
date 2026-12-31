# Mobile: Android Bluetooth LE

Load with `mobile-android.md` for any scan, GATT or BLE permission code. The device side is in
`firmware-esp-idf.md` §5 and §9.

## Table of contents
- [6. Bluetooth LE](#6-bluetooth-le)
- [Flags](#flags)

---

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
- Callbacks arrive on a binder thread: hop to your own dispatcher before touching state; log each op's start, result and status code at DEBUG (`mobile-android.md` §7).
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

## Flags

- BLE: issuing a GATT op before the previous callback; no timeout on a GATT call; `withTimeout` around one (a timeout then looks like a cancellation); a callback that completes whatever operation is waiting; another operation on a connection where one timed out; `close()` missing on any path; treating advertisement data as proof; scanning with no filter or no stop; unbounded 133 retries
- `BLUETOOTH_SCAN` without `neverForLocation` when location isn't derived and no beacon-filtering reason is documented; location permission requested on API 31+ for BLE alone
