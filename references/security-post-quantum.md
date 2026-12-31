# Security: Post-Quantum Readiness & Crypto-Agility

Load when the change picks or upgrades an algorithm, a TLS version, a key-wrapping scheme or a signed
format, or for a crypto inventory. Everyday crypto rules are in `security-auth-crypto.md` A04.

## 11. Post-Quantum Readiness & Crypto-Agility

A cryptographically relevant quantum computer (CRQC) breaks every public-key algorithm in common use today: RSA, ECDH/ECDSA, X25519/Ed25519 (Shor). It only weakens symmetric crypto and hashes (Grover), so AES-256, SHA-256+, HMAC, Argon2id and bcrypt stay. The replacements are NIST **FIPS 203 ML-KEM** (key establishment), **FIPS 204 ML-DSA** and **FIPS 205 SLH-DSA** (signatures). NIST IR 8547 (draft) plans to deprecate 112-bit RSA/ECC after 2030 and disallow it after 2035. Use **2030** as the planning horizon.

Two risks, two urgencies:
- **Confidentiality — harvest now, decrypt later (act now).** Traffic and wrapped keys recorded today can be decrypted once a CRQC exists. Anything that must stay secret past 2030 needs post-quantum key exchange **today**.
- **Authenticity — forgery (plan now, migrate later).** A signature can only be forged once a CRQC exists, so short-lived tokens and real-time challenge-response are low risk. What matters is **long-lived roots of trust that can't be changed in the field**: firmware signing keys, device identity keys, private CAs, pinned keys. Those need agility designed in now.

**Rules**
- **Symmetric floor:** new encryption uses AES-256-GCM (name the key size: a 32-byte key, Tink `AES256_GCM`, never "the default"); hashes are SHA-256 or stronger; MACs are HMAC-SHA256+. Existing AES-128 is still NIST-acceptable — don't churn it, just don't choose it for new work.
- **TLS 1.3 with hybrid key exchange on every hop.** Hybrid `X25519MLKEM768` exists only in TLS 1.3, so TLS 1.2 can't carry post-quantum key exchange. Current runtimes offer the hybrid group by default: Go ≥ 1.24, Node ≥ 22.20 / 24.5, and OpenSSL ≥ 3.5, which is what Python's `ssl` and .NET on Linux link against. So: **keep runtimes current, and never pin a TLS version, cipher or group list that drops TLS 1.3 or the hybrid group.** Allow TLS 1.2 only for a named client that needs it, and record the reason. Where TLS terminates on a platform (App Service front end, Front Door, a CDN, a managed DB gateway), the platform decides the key-exchange groups: check what it offers, record it in the inventory, and don't assume.
- **Wrap keys symmetrically.** In envelope encryption, wrap the data keys with a **symmetric** key-encryption key (AES-256 key wrap, a managed-HSM AES key, or the provider's symmetric KMS key). A data key wrapped with RSA-OAEP or ECDH and stored next to long-lived data is a harvest-now target.
- **Crypto-agility — the algorithm is data, not code:**
  - Every signed or encrypted format carries an algorithm or version identifier: JWT `alg` + `kid`, a COSE/JOSE header, or a **version byte** in a custom protocol.
  - Stored public keys and ciphertexts keep their algorithm next to them (an `alg` column or key metadata), so old and new can coexist.
  - Verifiers take their **allow-list of algorithms from config**. It is still pinned: never "whatever the token says".
  - All crypto calls go through **one place per service** (an adapter or `core/crypto` module), so swapping an algorithm is one change, not a search.
  - Migrations run **side by side**: verifiers accept old and new (or a hybrid/composite) during a rollout window, then drop the old. No downgrade: once a key or device is on the new algorithm, the old one is rejected for it.
- **Post-quantum signatures when the ecosystem is ready, never hand-rolled.** ML-DSA for JOSE/COSE is standardized (RFC 9964: `ML-DSA-44/65/87`, key type `AKP`). For tokens an IdP issues (Entra ID), follow the IdP's roadmap; agility makes adoption a config change. Library status (check `IsSupported` / release notes before relying on it):
  - .NET 10: `MLKem` stable; `MLDsa`, `SlhDsa`, `CompositeMLDsa` experimental (`SYSLIB5006`). Needs Windows with PQC CNG or Linux with OpenSSL ≥ 3.5.
  - Python: `cryptography` ≥ 48 (ML-KEM, ML-DSA under `hazmat`).
  - Go: `crypto/mlkem` since 1.24; check the release notes for ML-DSA in the standard library.
  - Node: ML-KEM / ML-DSA through `crypto` on OpenSSL 3.5-based releases.
- **Only NIST-final algorithms, through vetted libraries.** No pre-standard drafts (`Kyber`, `Dilithium`, `X25519Kyber768Draft00`), and no evaluation-grade libraries (liboqs, Espressif `esp-pqc`) in production. No home-made hybrid combiners: use the standardized hybrid TLS group or composite signatures.
- **Size the formats.** Post-quantum keys and signatures are large. Size headers, DB columns, BLE payloads (`firmware-esp-idf.md` §9) and certificate chains before adopting.

  | Algorithm | Public key | Signature / ciphertext | Classical comparison |
  |---|---|---|---|
  | ML-KEM-768 | 1,184 B | 1,088 B ciphertext | X25519: 32 B |
  | ML-DSA-44 | 1,312 B | 2,420 B | Ed25519: 32 B key, 64 B sig |
  | ML-DSA-65 | 1,952 B | 3,309 B | ECDSA P-256: ~64 B key and sig |

- **Crypto inventory.** Each project keeps a short table of what uses crypto. Put it in the README's security section, or in `docs/security/crypto-inventory.md` if the project already has `docs/security/` (the Scope rule in `SKILL.md`). Columns: **use · algorithm · where · key lifetime · how long the protected data must stay secret / signature must stay trusted · PQ status · migration path or accepted risk (with owner)**. Update it in the same change as any crypto change.
- **Decide with the Mosca test.** If *how long the data must stay secret* + *how long migration will take* reaches past 2030, migrate key exchange now. If a root of trust can't be rotated in the field and the device outlives 2030, record it as an accepted risk with an owner (`security-threat-model-and-tests.md` §2).

**Flags:**
- A hop carrying data that must stay confidential past 2030 that's capped at TLS 1.2, or configured with a cipher/group list that excludes `X25519MLKEM768`
- TLS 1.2 allowed with no named client and recorded reason
- Data keys wrapped with RSA/ECDH and stored alongside long-lived data
- AES-128, or an unspecified key size, chosen for new encryption
- A signed/encrypted format or device protocol with no algorithm or version field; public keys stored without their algorithm
- A verifier's algorithm hard-coded at several call sites instead of one config allow-list; an algorithm read from the token itself
- Pre-standard PQ algorithms, evaluation-grade PQ libraries, or a hand-rolled hybrid combiner in production
- A long-lived root of trust (firmware signing, device identity, private CA, pinned key) with no migration path or accepted-risk entry
- A crypto change with no matching update to the project's crypto inventory
