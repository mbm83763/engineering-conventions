# Security: OWASP Conventions (Entry Point)

Security conventions for the house stacks, built on the OWASP lists and
mapped onto the house architecture (feature folders, gateway middleware
chain, `schema/` / `responses/` / `repository.ts` / `adapters/`, `lib/api`
boundary, router → sub-agent → tool agent design). Security is built in the
same places everything else is, not bolted on per endpoint.

This file covers how to apply the rules, which detail file to load, and the
consolidated review checklist. The detail lives in four sibling files.

## Table of contents
1. [How to apply](#1-how-to-apply)
2. [Which file to load](#2-which-file-to-load)
3. [Consolidated review checklist](#3-consolidated-review-checklist)
4. [OWASP ID quick reference](#4-owasp-id-quick-reference)

---

## 1. How to apply

- **Writing code:** apply the convention for each category the change touches. Most are already satisfied by following `backend-architecture.md` and the frontend files. The security files say *which* existing convention covers *which* risk, and add what the architecture alone doesn't.
- **Before building** a feature that crosses a trust boundary, do the lightweight threat model (`security-threat-model-and-tests.md` §1–2), and add the matching security tests (§4) alongside the feature tests.
- **Reviewing code:** use the **Flags** in each detail file as the per-category checklist, then finish with §3 below. Tag every security finding with its OWASP ID (e.g. `A01 / API1`, `LLM06`, `ASI03`) so severity and category are unambiguous.
- **Defaults:** deny by default, fail closed, enforce on the server, allow-list over block-list, least privilege, and treat the model as untrusted. When unsure whether something is a security boundary, treat it as one.
- **Scope:** don't add speculative hardening for threats the feature can't have (no SSRF guard on code that never makes outbound requests). The Scope rule in `SKILL.md` still holds. But a missing control on a real boundary is a defect, not an optional extra.
- **Environment:** all security tooling and testing follows the Environment Restrictions in `~/.claude/CLAUDE.md`. Static analysis and dependency audits run locally. Dynamic scanning runs only against a confirmed-local instance.

---

## 2. Which file to load

| Working on | Load |
|---|---|
| Any endpoint, repository, adapter, webhook, auth, query, OAuth/OIDC flow, or outbound call | `security-web-api.md` — OWASP Top 10:2025 (A01–A10) + API Security Top 10:2023 (API1–API10) — plus the stack's file for the unsafe/safe code: `backend-fastapi.md`, `backend-hono.md`, `backend-aspnet.md` or `backend-go.md` §4 |
| Prompts, model calls, model-output parsing, tools, sub-agents, memory, retrieval, guards/critics | `security-llm-agentic.md` — LLM Top 10:2025 (LLM01–LLM10) + Agentic Top 10:2026 (ASI01–ASI10), reference design table |
| Passwords, sessions/JWT/refresh tokens, file uploads, headers/CSP, rate limits, error responses, security logging, secrets in code | `security-topics.md` §1–8 |
| React/Vite pages: rendering untrusted content, URLs/redirects, token storage, CSRF, env vars, build output | `security-topics.md` §9 |
| Product analytics: vendor keys, what leaves the system, session replay, identify/reset | `product-analytics.md` §8 |
| Post-quantum readiness, TLS versions/groups, key wrapping, crypto-agility (algorithm ids, algorithms stored with keys), the crypto inventory | `security-topics.md` §11 |
| Honeypots: decoy paths, temporary IP blocks, decoy keys/accounts/records (optional) | `security-topics.md` §12 |
| Parsing untrusted XML/documents/CSV (incl. XXE, SVG/DOCX/XLSX, entity-expansion DoS, spreadsheet formula injection) | `security-topics.md` §10 |
| CI/CD pipelines, pipeline secrets, container images, Azure App Service config, edge/proxy & request smuggling | `security-cicd-and-deploy.md` |
| Planning a feature, picking ASVS depth, writing security tests, running scanners | `security-threat-model-and-tests.md` |
| Android app: token/secret storage, network security config, exported components, WebViews, BLE pairing and permissions, release hardening | `mobile-android.md` §4–6 and §11 — OWASP Mobile Top 10:2024 (M1–M10) / MASVS mapping. The API it calls is still reviewed with `security-web-api.md` |
| Flutter app: secure storage, iOS ATS, TLS adapter and pinning, deep links, WebViews, BLE, platform channels, release hardening | `mobile-flutter.md` §4–6, §9 and §12 — OWASP Mobile Top 10:2024 (M1–M10); `mobile-android.md` §5 and §8 for the `android/` host. The API it calls is still reviewed with `security-web-api.md` |
| WPF desktop app: direct database access, DPAPI token storage, secrets in the binary or `appsettings.json`, code signing and the update feed, process launching, XAML loading, WebView2, named pipes | `desktop-wpf.md` §5, §7, §9–10 and §13 — OWASP Desktop App Security Top 10:2021 (DA1–DA10). The API it calls is still reviewed with `security-web-api.md`; a shared database it connects to, with `backend-database.md` |
| Smart contracts and dApps: access control, reentrancy, oracles and flash loans, signatures, upgrades, deploy keys, approvals, chain indexing, wallet login | `contracts-solidity.md` §3–9 and §11 — OWASP Smart Contract Top 10:2026 (SC01–SC10). The backend that indexes or verifies on-chain data is still reviewed with `security-web-api.md`; the dApp pages with `security-topics.md` §9 |
| ESP32 firmware: key storage, flash encryption, Secure Boot, BLE GATT input, OTA, debug interfaces | `firmware-esp-idf.md` §5–7 and §11 — OWASP IoT Top 10 (I1–I10) mapping |
| A protocol between devices (phone ↔ peripheral ↔ API): challenge-response, signatures, replay | `firmware-esp-idf.md` §9 for the device side, `security-web-api.md` A04/A07 for the server side, and a threat model (`security-threat-model-and-tests.md` §1–2) covering every hop |
| Any review | This file's §3, plus the detail file(s) for what the change touches |

Load the detail file **alongside** the layer file (`backend-architecture.md`,
`frontend-*.md`). The security files build on its structure and point back
to its numbered API design items (e.g. "API item 17").

---

## 3. Consolidated review checklist

Quick pass for any review. Each line names its source.

**Access & identity**
- [ ] Every route authenticated by default; public ones explicitly marked (A01)
- [ ] Owned-resource queries scoped by caller identity, not request input; other-owner → 404 (A01 / API1)
- [ ] Privileged operations behind their own scope/route group (A01 / API5)
- [ ] JWT/session validation complete; session rotated on login; server-side logout (A07, `security-topics.md` §2)
- [ ] Credential/OTP endpoints rate-limited per account and per IP (A07, `security-topics.md` §5)
- [ ] OAuth/OIDC flows: `redirect_uri` exact-match allow-list, single-use session-bound `state`, PKCE, scope checked, ID token not accepted as an access token (A07)

**Input & output**
- [ ] Write schemas reject unknown fields; repository updates take a patch type limited to updatable fields; responses use DTOs, never entities (API3)
- [ ] All queries parameterized; dynamic identifiers allow-listed; no shell with input (A05)
- [ ] Output escaped at the sink; no raw HTML from input or model output (A05 / LLM05, `security-topics.md` §9)
- [ ] Uploads checked by content, size-capped while streaming, stored privately (`security-topics.md` §3)
- [ ] Page-size max, body limits, flow-level limits on sensitive flows (API4 / API6)
- [ ] Untrusted XML parsed with DTD/external entities/XInclude disabled and expansion bounded; CSV/XLSX exports neutralize leading `= + - @` (A05 / A08, `security-topics.md` §10)

**Integrity & dependencies**
- [ ] Webhooks verified over the raw body, with timestamp window and replay check, before use (A08)
- [ ] No unsafe deserializers on untrusted input (A08)
- [ ] Lockfile updated with any dependency change; no known critical advisories (A03)
- [ ] Outbound URLs from input allow-listed; redirects off (A01 SSRF / API7)
- [ ] Adapters validate third-party responses; every outbound call has a timeout (API10 / A10)

**Crypto & secrets**
- [ ] Argon2id/bcrypt for passwords; CSPRNG tokens stored hashed; constant-time compares (A04, `security-topics.md` §1)
- [ ] Secrets only via the single loader, masked types, never logged or bundled (`security-topics.md` §8, §9)
- [ ] TLS 1.3 with the hybrid PQ group not excluded; data keys wrapped symmetrically; AES-256 for new encryption; algorithm ids in formats and stored with keys; crypto inventory updated (A04, `security-topics.md` §11)

**Configuration & errors**
- [ ] Debug/docs gated to local; security headers + CSP set; CORS explicit (A02, `security-topics.md` §4)
- [ ] Errors go through the envelope; no internals or echoed input; request ID returned (A02, `security-topics.md` §6)
- [ ] Checks fail closed; no swallowed exceptions; bounded retries (A10)

**Logging**
- [ ] Security events use the shared vocabulary with request ID (A09, `security-topics.md` §7)
- [ ] If the project limits repeated `422`s: never after a single one, blocks expire, and blocking stops when many clients trip at once (`security-topics.md` §5)
- [ ] If the project uses honeypots: path blocks are temporary, decoy credentials grant nothing and alert a person, no decoy values in the repo (A09, `security-topics.md` §12)
- [ ] No secrets or unmasked personal data in logs, prompts, or traces (A09 / LLM02)

**LLM & agents** (`security-llm-agentic.md`)
- [ ] Untrusted content delimited, never interpolated into instructions (LLM01)
- [ ] Business/security rules enforced in code, not only in prompts (LLM06, ASI01)
- [ ] Model output schema-validated against closed sets; failure → handoff (LLM05)
- [ ] Tools close over session identity; no model-supplied customer IDs; writes guarded and idempotent (ASI02 / ASI03)
- [ ] Retrieval filtered by audience/tenant inside the search (LLM08)
- [ ] Memory scoped per session and not authoritative (ASI06)
- [ ] Inter-agent messages typed and validated (ASI07)
- [ ] Iteration, tool-call, and token caps with fail-closed handoff (LLM10 / ASI08)
- [ ] Commitments in replies sanctioned by code; critic/guard in place (LLM09 / ASI09)
- [ ] Kill switch for write-capable tools and sub-agents (ASI10)

**Frontend** (`security-topics.md` §9)
- [ ] No secrets in `VITE_*`; tokens not in web storage or persisted stores
- [ ] CSRF covered for cookie auth; redirects same-origin only; user URLs protocol-checked

**Desktop (WPF)** (`desktop-wpf.md`)
- [ ] Nothing secret in the binary or `appsettings.json`; tokens under DPAPI or MSAL's cache (DA3, `desktop-wpf.md` §7)
- [ ] Direct database access only for an internal tool, with per-user logins, database-enforced permissions, verified TLS, and no migrations from the app (DA2 / DA5 / DA7, `desktop-wpf.md` §5)
- [ ] Releases code-signed and the update feed HTTPS-only; no shell launch of untrusted strings, no `XamlReader` on untrusted input (DA1 / DA8, `desktop-wpf.md` §9–10)

**Smart contracts** (`contracts-solidity.md`)
- [ ] Privileged functions behind `Ownable2Step`/`AccessControl`, held by a multisig with a timelock on public chains; a stranger-rejected test for each (SC01, `contracts-solidity.md` §3, §5)
- [ ] Checks → effects → interactions, `nonReentrant` on calls out, `SafeERC20`, no spot prices or block randomness (SC03 / SC06 / SC08, `contracts-solidity.md` §3)
- [ ] Not upgradeable without a recorded reason; if UUPS, storage layout validated and `initialize` atomic (SC10, `contracts-solidity.md` §4)
- [ ] No private key anywhere in the repo, `.env` or CI; agent transactions only on a local chain (`contracts-solidity.md` §7)
- [ ] Backend acts only on finalized, self-fetched receipts; dApp simulates before writing and asks for exact approvals (`contracts-solidity.md` §8–9)

**Build, deploy & runtime** (`security-cicd-and-deploy.md`)
- [ ] No event data interpolated into pipeline shell steps; job token least-privilege; actions/workflows pinned to SHA (A03)
- [ ] Cloud auth via OIDC with repo+ref-scoped trust; no long-lived secret in CI; logs/artifacts secret-scanned (A03)
- [ ] Image runs non-root, base pinned by digest, no secrets in layers, scanned in CI (A03)
- [ ] App Service: Key Vault references, scoped managed identity, SCM/FTP basic auth off, HTTPS-only + TLS 1.3 minimum (1.2 only for a named client) (A02)
- [ ] `no-store` on dynamic/authed responses; inbound header/read timeout set; in-container proxy (if any) rejects CL+TE (A08 / A10)

**Verification** (`security-threat-model-and-tests.md`)
- [ ] Threat model present for boundary-crossing changes, each row with a mitigation location and a test
- [ ] The minimum security test set (§4) exists for new owned resources and write endpoints

---

## 4. OWASP ID quick reference

| Top 10:2025 | API Top 10:2023 | LLM Top 10:2025 | Agentic Top 10:2026 |
|---|---|---|---|
| A01 Broken Access Control | API1 Broken Object Level Authorization | LLM01 Prompt Injection | ASI01 Agent Goal Hijack |
| A02 Security Misconfiguration | API2 Broken Authentication | LLM02 Sensitive Information Disclosure | ASI02 Tool Misuse & Exploitation |
| A03 Software Supply Chain Failures | API3 Broken Object Property Level Authorization | LLM03 Supply Chain | ASI03 Identity & Privilege Abuse |
| A04 Cryptographic Failures | API4 Unrestricted Resource Consumption | LLM04 Data & Model Poisoning | ASI04 Agentic Supply Chain Vulnerabilities |
| A05 Injection | API5 Broken Function Level Authorization | LLM05 Improper Output Handling | ASI05 Unexpected Code Execution |
| A06 Insecure Design | API6 Unrestricted Access to Sensitive Business Flows | LLM06 Excessive Agency | ASI06 Memory & Context Poisoning |
| A07 Authentication Failures | API7 Server-Side Request Forgery | LLM07 System Prompt Leakage | ASI07 Insecure Inter-Agent Communication |
| A08 Software or Data Integrity Failures | API8 Security Misconfiguration | LLM08 Vector & Embedding Weaknesses | ASI08 Cascading Failures |
| A09 Security Logging & Alerting Failures | API9 Improper Inventory Management | LLM09 Misinformation | ASI09 Human-Agent Trust Exploitation |
| A10 Mishandling of Exceptional Conditions | API10 Unsafe Consumption of APIs | LLM10 Unbounded Consumption | ASI10 Rogue Agents |

| Mobile Top 10:2024 (`mobile-android.md` §11, `mobile-flutter.md` §12) | Desktop App Security Top 10:2021 (`desktop-wpf.md` §13) | Smart Contract Top 10:2026 (`contracts-solidity.md` §11) | IoT Top 10:2018 (`firmware-esp-idf.md` §11) |
|---|---|---|---|
| M1 Improper Credential Usage | DA1 Injections | SC01 Access Control Vulnerabilities | I1 Weak, Guessable, or Hardcoded Passwords |
| M2 Inadequate Supply Chain Security | DA2 Broken Authentication & Session Management | SC02 Business Logic Vulnerabilities | I2 Insecure Network Services |
| M3 Insecure Authentication/Authorization | DA3 Sensitive Data Exposure | SC03 Price Oracle Manipulation | I3 Insecure Ecosystem Interfaces |
| M4 Insufficient Input/Output Validation | DA4 Improper Cryptography Usage | SC04 Flash Loan–Facilitated Attacks | I4 Lack of Secure Update Mechanism |
| M5 Insecure Communication | DA5 Improper Authorization | SC05 Lack of Input Validation | I5 Use of Insecure or Outdated Components |
| M6 Inadequate Privacy Controls | DA6 Security Misconfiguration | SC06 Unchecked External Calls | I6 Insufficient Privacy Protection |
| M7 Insufficient Binary Protections | DA7 Insecure Communication | SC07 Arithmetic Errors (Rounding & Precision) | I7 Insecure Data Transfer and Storage |
| M8 Security Misconfiguration | DA8 Poor Code Quality | SC08 Reentrancy Attacks | I8 Lack of Device Management |
| M9 Insecure Data Storage | DA9 Using Components with Known Vulnerabilities | SC09 Integer Overflow and Underflow | I9 Insecure Default Settings |
| M10 Insufficient Cryptography | DA10 Insufficient Logging & Monitoring | SC10 Proxy & Upgradeability Vulnerabilities | I10 Lack of Physical Hardening |

**Severity when tagging findings:**
- **CRITICAL:** remotely exploitable data exposure or unauthorized action.
- **HIGH:** exploitable with some precondition, or a missing control on money, account changes, or personal data.
- **MEDIUM:** defense-in-depth gap on a real boundary.
- **LOW:** hardening or hygiene.

Each finding is written as What / Why / Fix, worst first, as set out in `SKILL.md` → Review output. Every Why starts with its source: an OWASP ID, a house rule (`file.md` §N or Flags), or "Judgment". Non-security findings in the same review use the scale given there.
