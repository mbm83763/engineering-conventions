# Firmware: ESP-IDF (ESP32 family)

House conventions for firmware written in C on ESP-IDF (v5.x), for the
ESP32 family (C3, S3, C6 and the classic ESP32): project layout, FreeRTOS,
error handling, logging, NimBLE, key storage and device hardening, and
testing. Tooling and the `check` command are in `tooling-apps.md` §10.

The device is a security boundary you ship to someone else's desk: assume
anyone can hold it, read its flash, sniff its radio, and talk to its BLE
services. Design so that doing all of that still doesn't let them forge what
the device proves.

**Irreversible on real hardware — ask first:** burning eFuses, which includes
enabling flash encryption (Release mode), Secure Boot, NVS-encryption HMAC
keys, or disabling JTAG/USB, cannot be undone and can brick a board. These
fall under "Irreversible or outward-facing actions" in the Environment
Restrictions (`~/.claude/CLAUDE.md`): propose the exact command, and let the
user run it.

## Table of contents
- [Checks before done](#checks-before-done)
1. [Project layout](#1-project-layout)
2. [Tasks and concurrency](#2-tasks-and-concurrency)
3. [Error handling](#3-error-handling)
4. [Logging](#4-logging)
5. [Bluetooth LE (NimBLE)](#5-bluetooth-le-nimble)
6. [Secrets and key storage](#6-secrets-and-key-storage)
7. [Device hardening and updates](#7-device-hardening-and-updates)
8. [Power, watchdogs and reliability](#8-power-watchdogs-and-reliability)
9. [Crypto and device protocols](#9-crypto-and-device-protocols)
10. [Testing](#10-testing)
11. [OWASP IoT Top 10 mapping](#11-owasp-iot-top-10-mapping)
- [Flags](#flags)

---

## Checks before done

The minimum before calling a change done (`SKILL.md` → Verification Before Done): `idf.py build` (warnings read, `-Werror` on project components), host-target Unity tests (`idf.py --preview set-target linux` build of the test app); on-device behaviour (BLE, radio, power, flashing) needs a human — report it as unverified with the exact steps.

## 1. Project layout

```
firmware/                      # (or the device's name in a monorepo, e.g. beacon/)
  CMakeLists.txt               # project(); PROJECT_VER from the repo version (git-and-release.md §6)
  sdkconfig.defaults           # committed; sdkconfig is generated and gitignored
  sdkconfig.defaults.esp32c3   # per-target overrides
  partitions.csv               # explicit partition table (nvs, nvs_keys, phy_init, factory/ota_0/ota_1)
  main/
    CMakeLists.txt
    idf_component.yml          # managed components, pinned; dependencies.lock committed at the root
    main.c                     # app_main(): init in order, start tasks, return — no logic here
    Kconfig.projbuild          # project options (advertising interval, rate limits)
  components/
    <name>/                    # one responsibility each: ble_adv, gatt_challenge, signer, key_store
      CMakeLists.txt           # idf_component_register(SRCS ... INCLUDE_DIRS include REQUIRES ... PRIV_REQUIRES ...)
      include/<name>.h         # the public API — the only header other components include
      src/<name>.c             # static functions + state; nothing exported that isn't in the header
      test/test_<name>.c       # Unity tests (§10)
  test_app/                    # builds the component tests (host `linux` target and on-device)
```

- **Components are the feature folders of firmware.** Each owns one job and exposes a small header (Interface Segregation). Hardware access lives in its own component (`key_store` wraps NVS; `ble_adv` wraps NimBLE) so pure logic (`protocol`, payload encoding) has no hardware dependency and builds on the host target.
- **`REQUIRES` vs `PRIV_REQUIRES`:** a dependency only used in `.c` files is `PRIV_REQUIRES`, so it doesn't leak into every consumer.
- **No globals across components.** State is `static` inside a component's `.c`; others reach it through the header API. A component's `init()` takes its dependencies or config struct (Dependency Inversion in C).
- **Partition table is explicit** and documented; never rely on the default single-app table once NVS keys or OTA are involved.

## 2. Tasks and concurrency

- **Few tasks, each with one job**, created in `app_main()` with explicit stack size and priority constants in one header. Measure stacks with `uxTaskGetStackHighWaterMark()` in a debug build and size with headroom; don't guess large.
- **Tasks talk through queues** (`xQueueSend`/`xQueueReceive`) or event groups — not shared variables. When shared state is unavoidable, guard it with a mutex and keep the critical section short.
- **Callbacks don't do work.** NimBLE host callbacks, timer callbacks and ISRs copy the input and post it to a task's queue. Signing, NVS access and anything that can block runs in that task. ISRs are `IRAM_ATTR` and use only `...FromISR` APIs.
- **No busy-waits or `vTaskDelay` polling loops** where an event, queue or notification exists.
- **Timeouts everywhere:** every `xQueueReceive`/`xSemaphoreTake` that can wait has a finite timeout and handles expiry, except a task's main loop idling on its own queue.

## 3. Error handling

- **Every fallible function returns `esp_err_t`** and the caller checks it. Use `esp_check.h`: `ESP_RETURN_ON_ERROR(x, TAG, "msg")`, `ESP_GOTO_ON_ERROR(...)` for cleanup paths, `ESP_RETURN_ON_FALSE(cond, ESP_ERR_INVALID_ARG, TAG, "msg")` for argument checks.
- **`ESP_ERROR_CHECK` only at init**, for failures the device genuinely can't run without (it aborts and reboots). Never in a runtime path triggered by radio input — a malformed BLE write must not be able to reboot the device.
- **Component-specific error codes** from a base (`ESP_ERR_<COMPONENT>_BASE + n`) when callers need to distinguish failures; otherwise the standard `ESP_ERR_INVALID_ARG/SIZE/STATE/NOT_FOUND/TIMEOUT`.
- **Fail closed.** If the key can't be loaded, the device doesn't advertise as ready and doesn't sign; it doesn't fall back to a default key.
- Log or return, not both (`backend-logging.md` §1 rule 7): the layer that decides what to do with an error logs it once.

## 4. Logging

- `ESP_LOGE/W/I/D/V(TAG, ...)` with one `static const char *TAG = "<component>";` per component. Messages are event-style and terse: `ESP_LOGI(TAG, "gatt.challenge.signed len=%u", (unsigned)len)`.
- **Default level INFO in development, WARN in production builds** (`CONFIG_LOG_DEFAULT_LEVEL` in `sdkconfig.defaults` per build profile); `CONFIG_LOG_MAXIMUM_LEVEL` caps what's compiled in, so DEBUG strings don't ship.
- **Never log** private keys or seeds, nonces/challenges, signatures, provisioning secrets, or full payloads. Log lengths, result codes, and a short non-secret ID.
- Use correct format specifiers (`%" PRIu32 "`, `%u` with a cast) — `-Wformat` is part of `-Werror` (`tooling-apps.md` §10).
- No `printf` outside a deliberate console/CLI component.

## 5. Bluetooth LE (NimBLE)

- **NimBLE, not Bluedroid**, for BLE-only devices (`CONFIG_BT_NIMBLE_ENABLED=y`, Bluedroid off): smaller and the Espressif default for BLE peripherals. Set `CONFIG_BT_NIMBLE_MAX_CONNECTIONS` to what the design needs (often 1–3).
- **Advertising:** a custom 128-bit service UUID; service data carries only non-secret, fixed-size fields (device public ID, battery %, firmware version) in a documented byte layout with a version byte first, so the format can evolve. Keep within 31 bytes (legacy) or move to the scan response. Restart advertising after every disconnect and on `BLE_GAP_EVENT_ADV_COMPLETE`.
- **GATT services are a public API.** Document every characteristic (UUID, properties, exact length, encoding) in the repo's protocol doc, and version the layout.
- **Validate every write in the access callback** before copying: exact or bounded length (`OS_MBUF_PKTLEN(ctxt->om)`), then `ble_hs_mbuf_to_flat()` into a fixed buffer. Wrong length → `BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN`; unexpected op → `BLE_ATT_ERR_UNLIKELY`. Never trust a length field inside the payload.
- **Rate-limit expensive operations** per connection and globally (e.g. at most N signatures per second, then reject or disconnect), and **disconnect idle connections** after a short timeout (`ble_gap_terminate`), so one client can't hold the only connection slot.
- **Notifications** go out with `ble_gatts_notify_custom()` only after the client subscribed (track subscription state from `BLE_GAP_EVENT_SUBSCRIBE`), from the worker task, not from inside the write callback.
- **Pairing/bonding is a design decision, not a default.** If the protocol already authenticates at the application layer (§9), unencrypted characteristics can be fine; if a characteristic carries anything secret or changes device state (config, provisioning), require an encrypted, authenticated link (`BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_WRITE_AUTHEN`) and LE Secure Connections.
- **No provisioning or debug characteristics in production builds.** Anything that writes keys or config is compiled only into a factory/provisioning build, or gated by a physical action.

```c
// Access callback: validate, copy into a fixed buffer, hand off to the signer task, return.
static int challenge_access_cb(uint16_t conn_handle, uint16_t attr_handle,
                               struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    if (ctxt->op != BLE_GATT_ACCESS_OP_WRITE_CHR) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    if (OS_MBUF_PKTLEN(ctxt->om) != CHALLENGE_LEN) {               // length first, before any copy
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    sign_request_t req = { .conn_handle = conn_handle };
    uint16_t copied = 0;
    if (ble_hs_mbuf_to_flat(ctxt->om, req.challenge, sizeof(req.challenge), &copied) != 0
        || copied != CHALLENGE_LEN) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    if (!rate_limit_allow(conn_handle) || xQueueSend(s_sign_queue, &req, 0) != pdTRUE) {
        return BLE_ATT_ERR_INSUFFICIENT_RES;                         // busy: reject, never block the host
    }
    return 0;                                                        // the signer task notifies the result
}
```

## 6. Secrets and key storage

- **Per-device secrets are written at provisioning**, never compiled into the image and never in `sdkconfig`, `Kconfig` defaults, or source. Provisioning generates or injects the key, writes an NVS image (`nvs_partition_gen.py`) or uses a factory-only command, and registers only the **public** part with the backend.
- **NVS encryption on** for the namespace holding secrets: on chips with the HMAC peripheral (C3, S3, C6…), `CONFIG_NVS_SEC_KEY_PROTECT_USING_HMAC` derives the NVS keys from an eFuse HMAC key (works without flash encryption); otherwise flash-encryption-based NVS encryption with an `nvs_keys` partition. Burning the HMAC eFuse key is irreversible — ask first.
- **Separate namespace** (`"keys"`) for secrets, opened read-only (`NVS_READONLY`) at runtime; only the provisioning path opens it read-write.
- **Keep secrets in RAM as briefly as possible:** load into a fixed buffer, use, and wipe with `sodium_memzero()` / `mbedtls_platform_zeroize()` — not `memset`, which the compiler may remove. Don't copy keys into heap buffers that get passed around.
- **A missing or malformed key is fatal for that function** (fail closed, §3): log `key_store.load.failed`, stop advertising as ready, and don't sign.

```c
esp_err_t key_store_load_seed(uint8_t seed[crypto_sign_SEEDBYTES])
{
    nvs_handle_t h;
    size_t len = crypto_sign_SEEDBYTES;
    esp_err_t ret = nvs_open("keys", NVS_READONLY, &h);             // read-only at runtime
    if (ret != ESP_OK) {
        return ret;
    }
    ret = nvs_get_blob(h, "seed", seed, &len);
    nvs_close(h);
    if (ret == ESP_OK && len != crypto_sign_SEEDBYTES) {
        ret = ESP_ERR_INVALID_SIZE;
    }
    if (ret != ESP_OK) {
        sodium_memzero(seed, crypto_sign_SEEDBYTES);                  // no partial key left behind
    }
    return ret;                                                      // caller fails closed: no fallback key
}
```

## 7. Device hardening and updates

For production devices (development boards stay open until the design is final):

- **Flash encryption** (Release mode) so a desoldered or dumped flash doesn't reveal keys or firmware. **Development mode** first while iterating — Release mode permanently blocks plaintext re-flashing.
- **Secure Boot v2** so only images signed with your key run. The signing key lives outside the repo (CI secret or HSM), never on a dev laptop in plain text; losing it means devices can't be updated.
- **Disable debug interfaces** in production: JTAG and USB-Serial-JTAG via eFuse (Secure Boot and flash encryption in Release mode burn it on first boot, unless `CONFIG_SECURE_BOOT_ALLOW_JTAG` is set, so leave that off), ROM download mode restricted with `CONFIG_SECURE_ENABLE_SECURE_ROM_DL_MODE`, or switched off with `CONFIG_SECURE_DISABLE_ROM_DL_MODE`.
- **OTA, if the device has it:** over HTTPS with certificate verification (`esp_crt_bundle`), images signed (Secure Boot verifies them), `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE` with the new app marking itself valid only after a self-test, and the anti-rollback security version bumped for security fixes. A device without OTA documents how it's updated (re-provisioning by hand) and what that means for a security fix.
- **Post-quantum status of the boot chain and update path:**
  - The mask ROM verifies only classical Secure Boot v2 signatures (RSA-3072 / ECDSA), so a device's root of trust is classical for its whole life. Espressif's `esp-pqc` component (ESP-IDF ≥ 6.0) adds a hybrid check, ML-DSA-65 plus the classical signature, in a modified second-stage bootloader on ESP32-C3/C5/C6. It also adds hybrid `X25519MLKEM768` TLS through an mbedTLS override. As of late 2026 it is **evaluation-grade: don't ship it in production**. Mainline mbedTLS / TF-PSA-Crypto is adding ML-DSA first and ML-KEM later.
  - Until a production-ready path exists, record the device's **expected field life** and its classical boot and identity keys as an accepted risk in the threat model and the crypto inventory (`security-post-quantum.md` §11). A device that outlives 2030 needs a planned way to adopt a post-quantum-verifying update. A device without OTA can never adopt it, so weigh that when deciding whether to add OTA.
  - OTA TLS stays classical for now. That's acceptable because the **image signature**, not the channel, authenticates the update, and firmware images are rarely confidential. If an image is confidential, say so in the threat model.
- **Each production step is a documented, scripted procedure** (`tools/provision/README`), run by a human, recording which eFuses were burned on which device.

## 8. Power, watchdogs and reliability

- **Task watchdog stays on** (`CONFIG_ESP_TASK_WDT_EN`), with long-running tasks subscribed and feeding it; the interrupt watchdog stays on. A hang must end in a reboot, not a dead device.
- **Check and log the reset reason** at boot (`esp_reset_reason()`), and count unexpected resets in NVS (non-secret namespace) so field failures are visible in the device's health data.
- **Power:** pick advertising intervals and connection parameters for the battery budget and document the expected battery life; use light sleep / `CONFIG_PM_ENABLE` with BLE modem sleep where the latency allows. Battery % reported by the device is measured (ADC + calibration via `esp_adc_cali`), not estimated.
- **Brownout detection on** (`CONFIG_ESP_BROWNOUT_DET`); NVS writes happen rarely (flash wear) and never in a tight loop.

## 9. Crypto and device protocols

- **Use library primitives only:** libsodium (`espressif/libsodium` component) for Ed25519 (`crypto_sign_detached`, keys from a 32-byte seed with `crypto_sign_seed_keypair`), mbedTLS / PSA for ECDSA, SHA-256, AES-GCM. No home-made constructions.
- **Randomness** comes from `esp_fill_random()` (libsodium's `randombytes` uses it). The hardware RNG is only a true RNG while the RF subsystem (Wi-Fi/BT) is running or `bootloader_random_enable()` is active — generate keys and nonces only then.
- **Ed25519 signing is deterministic** — no per-signature RNG needed, which is one reason to prefer it on devices.
- **Challenge-response design rules** (device side of a proof-of-presence or authentication protocol):
  - The **server** issues the nonce (single use, short TTL, bound to who asked); the device never decides freshness itself.
  - The device signs **a fixed-length, domain-separated digest** (e.g. a 32-byte hash of a context-prefixed message), never arbitrary caller-chosen bytes of arbitrary length — otherwise the device is a general signing oracle.
  - **A signature proves the device answered, not that it was nearby.** In a relay attack, a second phone next to the device passes the challenge on and returns a genuine signature. Signing can't stop that, and BLE round-trip times vary too much to measure distance. So for proof of presence: keep the nonce's life to seconds, bind it to the user and session, add a second signal where it matters (location, the site's Wi-Fi, a person on site), and write the relay risk that remains in the threat model.
  - The device's private key never leaves it; the server stores only the public key and verifies.
  - Byte layouts (endianness, lengths, encodings) are specified once in the protocol doc with **shared test vectors** that the firmware, the app and the server all assert in their tests.
  - **The protocol is algorithm-agile.** Every signed message starts with a **protocol version byte** that fixes the algorithm and layout, and the server stores the device key's **algorithm next to its public key**. The server accepts only the versions in its config allow-list. Once a device is registered on a newer version, the server rejects the older one *for that device* (no downgrade). Moving to a post-quantum signature is then a new version run side by side, not a breaking change (`security-post-quantum.md` §11).
- **Post-quantum signatures on the device:** Ed25519 stays the default until a production-ready ML-DSA ships in ESP-IDF (mainline mbedTLS / TF-PSA-Crypto). Challenge-response is verified in real time, so forgery only becomes possible once a CRQC exists; the version byte is what makes switching later cheap. When adopting ML-DSA-44, plan for its size: a 2,420-byte signature and a 1,312-byte public key, against 64 / 32 bytes for Ed25519. That is far beyond the default ATT MTU, so it needs a negotiated MTU (up to 517), GATT long reads or fragmented notifications with reassembly limits on the phone, and measured stack/heap for the signer.
- **Constant-time comparisons** (`sodium_memcmp`) for any secret-dependent comparison on the device.

```c
// Signer task. ESP_GOTO_ON_ERROR assigns to a local named `ret`.
static esp_err_t sign_challenge(const uint8_t challenge[CHALLENGE_LEN], uint8_t sig[crypto_sign_BYTES])
{
    esp_err_t ret = ESP_OK;
    uint8_t seed[crypto_sign_SEEDBYTES];
    uint8_t pk[crypto_sign_PUBLICKEYBYTES];
    uint8_t sk[crypto_sign_SECRETKEYBYTES];
    uint8_t digest[crypto_hash_sha256_BYTES];
    const uint8_t version = PROTOCOL_VERSION;

    ESP_GOTO_ON_ERROR(key_store_load_seed(seed), done, TAG, "key_store.load.failed");
    crypto_sign_seed_keypair(pk, sk, seed);

    // Domain-separated, fixed-length digest: context || version || challenge. Never sign caller bytes as-is.
    crypto_hash_sha256_state st;
    crypto_hash_sha256_init(&st);
    crypto_hash_sha256_update(&st, (const uint8_t *)SIGN_CONTEXT, sizeof(SIGN_CONTEXT) - 1);
    crypto_hash_sha256_update(&st, &version, 1);
    crypto_hash_sha256_update(&st, challenge, CHALLENGE_LEN);
    crypto_hash_sha256_final(&st, digest);
    crypto_sign_detached(sig, NULL, digest, sizeof(digest), sk);

done:
    sodium_memzero(seed, sizeof(seed));                              // not memset: the compiler can drop it
    sodium_memzero(sk, sizeof(sk));
    return ret;
}
```

## 10. Testing

- **Unity tests per component** in `components/<name>/test/`, built by `test_app/`. Logic with no hardware dependency (encoding, parsing, protocol, rate limiter, state machines) runs on the **`linux` host target** in `check` — fast, no board needed.
- **Crypto tests** assert the shared test vectors: given the vector's seed and message, the device code produces exactly the vector's signature.
- **On-device tests** (`pytest-embedded` with a board attached) cover BLE, NVS, and timing. Without a board, say so: what wasn't verified and the exact command to run (`SKILL.md` → Verification Before Done).
- **Fuzz the input parsers** (GATT write handlers, advertisement encoders) on the host target with random lengths and bytes — they must reject cleanly, never crash.
- A manual hardware checklist (advertises, connects, signs, survives disconnect mid-operation, recovers after reboot, battery reading sane) lives in the firmware README and is run before each release.

## 11. OWASP IoT Top 10 mapping

| ID | Where it's handled |
|---|---|
| I1 Weak, Guessable, or Hardcoded Passwords | §6 — per-device keys at provisioning, nothing compiled in |
| I2 Insecure Network Services | §5 — minimal GATT surface, validated writes, rate limits, no debug characteristics |
| I3 Insecure Ecosystem Interfaces | §9 — server-issued nonces, server-side verification; the API side per `security-web-api.md` |
| I4 Lack of Secure Update Mechanism | §7 — signed OTA with rollback, or a documented manual update path |
| I5 Use of Insecure or Outdated Components | Pinned IDF and components, `dependencies.lock`, Espressif advisories (`security-supply-chain.md` A03) |
| I6 Insufficient Privacy Protection | §4, §5 — no personal data advertised or logged |
| I7 Insecure Data Transfer and Storage | §6, §7 — encrypted NVS, flash encryption; signatures over the radio, no secrets in the clear |
| I8 Lack of Device Management | Device health (battery, firmware version, last seen, reset count) reported and visible to admins; devices can be retired server-side |
| I9 Insecure Default Settings | §7 — production profile closes debug, logs at WARN, provisioning compiled out |
| I10 Lack of Physical Hardening | §7 — flash encryption, Secure Boot, JTAG/download mode disabled |

---

## Flags

- Logic in `app_main()` beyond init-and-start; components reaching into each other's `static` state or private headers
- A secret, key, or per-device value in source, `Kconfig` defaults, `sdkconfig.defaults`, or a committed `sdkconfig`
- `ESP_ERROR_CHECK` (or `abort()`/`assert`) on a path reachable from radio input
- An unchecked `esp_err_t`; a key-load failure that falls back to a default instead of failing closed
- A GATT write handler that copies before checking length, trusts an embedded length field, or does blocking work in the callback
- No rate limit or idle-disconnect on an expensive or connection-holding service
- A device that signs arbitrary-length, caller-chosen data instead of a fixed-length, domain-separated digest
- A signed device message with no protocol version byte; a server key record without the key's algorithm; a server that accepts an older version from a device registered on a newer one
- Proof of presence that rests on the device's signature alone, with no relay attack in the threat model
- An evaluation-grade PQ component (`esp-pqc`, liboqs) in a production build; a device expected to outlive 2030 with no PQ entry in the threat model or crypto inventory
- Keys or nonces generated before the RNG has an entropy source
- `memset` used to wipe secrets; secrets copied to heap buffers
- Logging keys, nonces, signatures, or full payloads; DEBUG compiled into production
- Task watchdog disabled; tasks with guessed stacks never measured; busy-wait loops
- Production builds with JTAG/USB debug enabled, provisioning characteristics present, or flash encryption off
- An eFuse burn, flash-encryption Release mode, or Secure Boot enablement run without the user explicitly asking (Environment Restrictions)
- OTA without signature verification or rollback; a Secure Boot signing key in the repo
