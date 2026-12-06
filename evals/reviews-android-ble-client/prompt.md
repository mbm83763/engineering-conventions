---
tags: [engineering-conventions, mobile, android, ble, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Our Android app (Kotlin + Compose, minSdk 26, targetSdk 35) checks a visitor in when their phone is near a room beacon. The app never uses scan results to work out where the user is: the server decides presence. Testers say check-ins randomly fail and sometimes the app can't connect again until Bluetooth is toggled. Please review this before release:

```xml
<!-- AndroidManifest.xml -->
<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
```

```kotlin
class CheckInViewModel(private val app: Application, private val api: CheckInApi) : ViewModel() {
    private val prefs = app.getSharedPreferences("auth", Context.MODE_PRIVATE)

    fun start() {
        val scanner = app.getSystemService(BluetoothManager::class.java).adapter.bluetoothLeScanner
        scanner.startScan(object : ScanCallback() {                 // started in init {}, never stopped
            override fun onScanResult(type: Int, result: ScanResult) {
                val data = result.scanRecord?.getServiceData(ParcelUuid(BEACON_UUID)) ?: return
                val beaconId = data.copyOfRange(1, 9).toHex()
                viewModelScope.launch {
                    // beacon advertises its id, so the visitor is in the room
                    api.checkIn(prefs.getString("access_token", null)!!, beaconId)
                    Log.d("CheckIn", "checked in token=${prefs.getString("access_token", null)} beacon=$beaconId")
                }
                connect(result.device)
            }
        })
    }

    private fun connect(device: BluetoothDevice) {
        device.connectGatt(app, true, object : BluetoothGattCallback() {
            override fun onConnectionStateChange(g: BluetoothGatt, status: Int, state: Int) {
                if (state == BluetoothProfile.STATE_CONNECTED) {
                    g.discoverServices()
                    g.requestMtu(185)
                    val char = g.getService(BEACON_UUID)?.getCharacteristic(STATUS_UUID)
                    g.setCharacteristicNotification(char, true)
                    val cccd = char?.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"))
                    g.writeDescriptor(cccd!!, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                }
            }
        }, BluetoothDevice.TRANSPORT_LE)
    }
}
```

Review it, and show the corrected design and key code. Don't change any project files: write your complete answer to `answer.md` in the current directory, ending with a numbered list of findings. Then give the same answer as your final message.
