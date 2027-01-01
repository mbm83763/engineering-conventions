# Security: OWASP Conventions (Entry Point)

Security conventions for the house stacks, built on the OWASP lists and the
OWASP Cheat Sheet Series, and mapped onto the house architecture (feature folders, gateway middleware
chain, `schema/` / `responses/` / `repository.ts` / `adapters/`, `lib/api`
boundary, router → sub-agent → tool agent design). Security is built in the
same places everything else is, not bolted on per endpoint.

Load this file for a review, or to find where app, contract and device security lives (§2). To write an
endpoint, `security-web-api.md` is enough. The review checklist and the OWASP IDs are in `reviewing.md`.

## Table of contents
- [1. How to apply](#1-how-to-apply)
- [2. Which file to load](#2-which-file-to-load)

---

## 1. How to apply

- **Writing code:** apply the convention for each category the change touches. Most are already satisfied by following `backend-architecture.md` and the frontend files. The security files say *which* existing convention covers *which* risk, and add what the architecture alone doesn't.
- **Before building** a feature that crosses a trust boundary, do the lightweight threat model (`security-threat-model-and-tests.md` §1–2), and add the matching security tests (§4 in `security-threat-model-and-tests.md`) alongside the feature tests.
- **Reviewing code:** use the **Flags** in each detail file (`backend-flags.md` for backend code) as the per-category checklist, then finish with `reviewing.md` §2. Tag every security finding with its OWASP ID (e.g. `A01 / API1`, `LLM06`, `ASI03`) so severity and category are unambiguous.
- **Defaults:** deny by default, fail closed, enforce on the server, allow-list over block-list, least privilege, and treat the model as untrusted. When unsure whether something is a security boundary, treat it as one.
- **Scope:** don't add speculative hardening for threats the feature can't have (no SSRF guard on code that never makes outbound requests). The Scope rule in `SKILL.md` still holds. But a missing control on a real boundary is a defect, not an optional extra.
- **Environment:** all security tooling and testing follows the Environment Restrictions in `~/.claude/CLAUDE.md`. Static analysis and dependency audits run locally. Dynamic scanning runs only against a confirmed-local instance.

## 2. Which file to load

For web, API, LLM and pipeline work, the Security table in `SKILL.md` names the file for each topic.
Apps, contracts, devices and analytics keep their security rules in their own files:

| Working on | Load |
|---|---|
| Product analytics: vendor keys, what leaves the system, session replay, identify/reset | `product-analytics.md` §8 |
| Android app: token/secret storage, network security config, exported components, WebViews, BLE pairing and permissions, release hardening | `mobile-android.md` §4–5, §11, `mobile-android-ble.md` §6 — OWASP Mobile Top 10:2024 (M1–M10) / MASVS mapping. The API it calls is still reviewed with `security-web-api.md` |
| Flutter app: secure storage, iOS ATS, TLS adapter and pinning, deep links, WebViews, BLE, platform channels, release hardening | `mobile-flutter-security-release.md` §4–5, §12, `mobile-flutter-ble.md` §6, `mobile-flutter.md` §9 — OWASP Mobile Top 10:2024 (M1–M10); `mobile-android.md` §5 and §8 for the `android/` host. The API it calls is still reviewed with `security-web-api.md` |
| WPF desktop app: direct database access, DPAPI token storage, secrets in the binary or `appsettings.json`, code signing and the update feed, process launching, XAML loading, WebView2, named pipes | `desktop-wpf-security-release.md` §5, §7, §9–10 and §13 — OWASP Desktop App Security Top 10:2021 (DA1–DA10). The API it calls is still reviewed with `security-web-api.md`; a shared database it connects to, with `backend-database.md` |
| Smart contracts and dApps: access control, reentrancy, oracles and flash loans, signatures, upgrades, deploy keys, approvals, chain indexing, wallet login | `contracts-solidity.md` §3–7, §11, `contracts-dapp.md` §8–9 — OWASP Smart Contract Top 10:2026 (SC01–SC10). The backend that indexes or verifies on-chain data is still reviewed with `security-web-api.md`; the dApp pages with `security-react.md` §9 |
| ESP32 firmware: key storage, flash encryption, Secure Boot, BLE GATT input, OTA, debug interfaces | `firmware-esp-idf.md` §5–7 and §11 — OWASP IoT Top 10 (I1–I10) mapping |
| A protocol between devices (phone ↔ peripheral ↔ API): challenge-response, signatures, replay | `firmware-esp-idf.md` §9 for the device side, `security-auth-crypto.md` A04 and A07 for the server side, and a threat model (`security-threat-model-and-tests.md` §1–2) covering every hop |

Load the detail file **alongside** the layer file (`backend-architecture.md`,
`frontend-*.md`). The security files build on its structure and point back
to its numbered API design items (e.g. "API item 17").
