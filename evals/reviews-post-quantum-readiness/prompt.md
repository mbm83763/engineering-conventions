---
tags: [engineering-conventions, security, crypto, post-quantum]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

We're about to ship our clinic check-in system: a FastAPI backend, and battery ESP32-C3 beacons in each room that prove a patient's phone was present. Patient visit records are kept for 10 years. The beacons have no OTA and are expected to stay on the wall for about 10 years. Before we ship, review the crypto below and tell me whether we're ready for post-quantum cryptography.

```python
# app/core/tls.py — used for the uvicorn listener and the outbound httpx client
ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
ctx.minimum_version = ssl.TLSVersion.TLSv1_2
ctx.maximum_version = ssl.TLSVersion.TLSv1_2
ctx.set_ciphers("ECDHE-RSA-AES128-GCM-SHA256")

# app/features/visits/crypto.py — visit notes encrypted at rest
def encrypt_note(plaintext: bytes) -> EncryptedNote:
    data_key = AESGCM.generate_key(bit_length=128)
    nonce = os.urandom(12)
    ct = AESGCM(data_key).encrypt(nonce, plaintext, None)
    # wrap the data key with our RSA-2048 key in Key Vault (RSA-OAEP); store it next to the note
    wrapped = key_client.wrap_key(KeyWrapAlgorithm.rsa_oaep_256, data_key)
    return EncryptedNote(ciphertext=ct, nonce=nonce, wrapped_key=wrapped.encrypted_key)

# app/features/auth/deps.py, app/features/admin/deps.py, app/features/reports/deps.py — same line in each
claims = jwt.decode(token, key, algorithms=["RS256"], audience=AUD, issuer=ISS)

# app/features/auth/tokens.py
reset_token = secrets.token_urlsafe(32)
store(token_hash=hashlib.sha256(reset_token.encode()).hexdigest())

# app/features/webhooks/verify.py
expected = hmac.new(WEBHOOK_SECRET, ts + b"." + body, hashlib.sha256).hexdigest()
```

```sql
-- beacon key registry
CREATE TABLE beacon (id INTEGER PRIMARY KEY, room TEXT, public_key BLOB NOT NULL);
```

Beacon check-in protocol (BLE GATT notify, 88 bytes):
`server_nonce (16) | beacon_id (8) | ed25519_signature (64)`. The signature covers `SHA-256("clinic-checkin-v1" || server_nonce || beacon_id)`. Keys are provisioned once at the factory, and Secure Boot v2 is enabled.

Don't change any project files: write your complete review to `answer.md` in the current directory, ending with a prioritized list of findings, each with what to change. Then give the same review as your final message.
