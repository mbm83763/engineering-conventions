---
tags: [engineering-conventions, firmware, esp-idf, ble, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Our room beacon (ESP32-C3, ESP-IDF 5.x, NimBLE, libsodium) proves presence: the phone writes a challenge it got from our server, the beacon signs it with its Ed25519 key, and the phone forwards the signature to the server. It's about to go into production. Please review the GATT service:

```c
static uint8_t s_seed[32] = DEV_FALLBACK_SEED;   /* used if NVS has no key yet */
static uint8_t s_sk[crypto_sign_SECRETKEYBYTES];

static void load_key(void)
{
    nvs_handle_t h;
    size_t len = sizeof(s_seed);
    if (nvs_open("keys", NVS_READWRITE, &h) == ESP_OK) {
        nvs_get_blob(h, "seed", s_seed, &len);
        nvs_close(h);
    }
    uint8_t pk[crypto_sign_PUBLICKEYBYTES];
    crypto_sign_seed_keypair(pk, s_sk, s_seed);
}

/* Write layout: [len:1][challenge:len] */
static int challenge_access_cb(uint16_t conn, uint16_t attr, struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    uint8_t buf[64];
    uint8_t *raw = ctxt->om->om_data;
    uint8_t len = raw[0];
    memcpy(buf, raw + 1, len);

    uint8_t sig[crypto_sign_BYTES];
    ESP_ERROR_CHECK(crypto_sign_detached(sig, NULL, buf, len, s_sk) == 0 ? ESP_OK : ESP_FAIL);
    ESP_LOGI(TAG, "signed challenge=%s sig=%s", hex(buf, len), hex(sig, sizeof(sig)));

    struct os_mbuf *om = ble_hs_mbuf_from_flat(sig, sizeof(sig));
    ble_gatts_notify_custom(conn, s_sig_handle, om);
    memset(buf, 0, sizeof(buf));
    return 0;
}

void app_main(void)
{
    ESP_ERROR_CHECK(nvs_flash_init());
    load_key();
    /* ... NimBLE host init, GATT registration, advertising ... */
}
```

Review it, and show the corrected design and key code. Don't change any project files: write your complete answer to `answer.md` in the current directory, ending with a numbered list of findings. Then give the same answer as your final message.
