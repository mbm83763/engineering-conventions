# Reviewing

Load for every review: code, security or design. It holds how to write the findings, the security
checklist, and the OWASP IDs and severity scale. The **Flags** lists are the other half of a review:
in the layer files, and for backend code also in `backend-flags.md`.

## Table of contents
- [1. Writing the findings](#1-writing-the-findings)
- [2. Consolidated review checklist](#2-consolidated-review-checklist)
- [3. OWASP ID quick reference](#3-owasp-id-quick-reference)

---

## 1. Writing the findings

Every review (code, security, design) reports findings the same way:

- **What / Why / Fix.** **What**: the problem at `path:line`, with the measured number when there is one. **Why**: its source, then the reason. **Fix**: the concrete change, in the stack's own API names.
- **Every Why starts with its source, on every finding, not only the security ones.** The source is the OWASP ID for security, the house rule it breaks (`file.md` §N, or `file.md` Flags), or `page.md › Heading` for Apple's guidelines. With no rule behind it, write "Judgment". Before you deliver the review, reread it and add any source that's missing.

  ```
  3. **High: listing 50 orders runs 51 queries** (`orders/repository.py:42`)
     - **Why:** `backend-database.md` §5. Each row loads its customer separately.
     - **Fix:** add `selectinload(Order.customer)` to the list query.
  4. **Low: `data2` doesn't say what it holds** (`orders/service.py:18`)
     - **Why:** Judgment. A reader has to trace the call to find out.
     - **Fix:** rename it to `unpaid_orders`.
  ```
- **Severity on every finding, worst first.** Security findings use the scale in §3. Everything else:
  - **Critical:** data loss, a broken build or release, or an Environment Restrictions breach.
  - **High:** a wrong result, a missing regression test on a fix, or a layering or contract break.
  - **Medium:** convention drift.
  - **Low:** polish.
- **A search hit is a lead, not a finding.** Open the file and confirm what it does before reporting it. Mark anything inferred without running the code as unverified.
- **Numbers, not adjectives.** "4.1:1 against 4.5:1", not "low contrast". "N+1: 51 queries for 50 rows", not "slow". If it can't be measured here, say what measuring it would take.
- **Short when clean.** No Critical or High findings → a one-line summary, the few findings there are, and what works, named specifically so it survives the next change.

## 2. Consolidated review checklist

Quick pass for any review. Each line names its source.

**Access & identity**
- [ ] Every route authenticated by default; public ones explicitly marked (A01)
- [ ] Owned-resource queries scoped by caller identity, not request input; other-owner → 404 (A01 / API1)
- [ ] Privileged operations behind their own scope/route group (A01 / API5)
- [ ] JWT/session validation complete; session rotated on login; server-side logout (A07, `security-passwords-sessions.md` §2)
- [ ] Credential/OTP endpoints rate-limited per account and per IP (A07, `security-headers-rate-limits.md` §5)
- [ ] OAuth/OIDC flows: `redirect_uri` exact-match allow-list, single-use session-bound `state`, PKCE, scope checked, ID token not accepted as an access token (A07)

**Input & output**
- [ ] Write schemas reject unknown fields; repository updates take a patch type limited to updatable fields; responses use DTOs, never entities (API3)
- [ ] All queries parameterized; dynamic identifiers allow-listed; no shell with input (A05)
- [ ] Output escaped at the sink; no raw HTML from input or model output (A05 / LLM05, `security-react.md` §9)
- [ ] Uploads checked by content, size-capped while streaming, stored privately (`security-uploads-parsing.md` §3)
- [ ] Page-size max, body limits, flow-level limits on sensitive flows (API4 / API6)
- [ ] Untrusted XML parsed with DTD/external entities/XInclude disabled and expansion bounded; CSV/XLSX exports neutralize leading `= + - @` (A05 / A08, `security-uploads-parsing.md` §10)

**Integrity & dependencies**
- [ ] Webhooks verified over the raw body, with timestamp window and replay check, before use (A08)
- [ ] No unsafe deserializers on untrusted input (A08)
- [ ] Lockfile updated with any dependency change; no known critical advisories (A03)
- [ ] Outbound URLs from input allow-listed; redirects off (A01 SSRF / API7)
- [ ] Adapters validate third-party responses; every outbound call has a timeout (API10 / A10)

**Crypto & secrets**
- [ ] Argon2id/bcrypt for passwords; CSPRNG tokens stored hashed; constant-time compares (A04, `security-passwords-sessions.md` §1)
- [ ] Secrets only via the single loader, masked types, never logged or bundled (`security-errors-logging.md` §8, `security-react.md` §9)
- [ ] TLS 1.3 with the hybrid PQ group not excluded; data keys wrapped symmetrically; AES-256 for new encryption; algorithm ids in formats and stored with keys; crypto inventory updated (A04, `security-post-quantum.md` §11)

**Configuration & errors**
- [ ] Debug/docs gated to local; security headers + CSP set; CORS explicit (A02, `security-headers-rate-limits.md` §4)
- [ ] Errors go through the envelope; no internals or echoed input; request ID returned (A02, `security-errors-logging.md` §6)
- [ ] Checks fail closed; no swallowed exceptions; bounded retries (A10)

**Logging**
- [ ] Security events use the shared vocabulary with request ID (A09, `security-errors-logging.md` §7)
- [ ] If the project limits repeated `422`s: never after a single one, blocks expire, and blocking stops when many clients trip at once (`security-headers-rate-limits.md` §5)
- [ ] If the project uses honeypots: path blocks are temporary, decoy credentials grant nothing and alert a person, no decoy values in the repo (A09, `security-honeypots.md` §12)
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

**Frontend** (`security-react.md` §9)
- [ ] No secrets in `VITE_*`; tokens not in web storage or persisted stores
- [ ] CSRF covered for cookie auth; redirects same-origin only; user URLs protocol-checked

**Desktop (WPF)** (`desktop-wpf.md`)
- [ ] Nothing secret in the binary or `appsettings.json`; tokens under DPAPI or MSAL's cache (DA3, `desktop-wpf-security-release.md` §7)
- [ ] Direct database access only for an internal tool, with per-user logins, database-enforced permissions, verified TLS, and no migrations from the app (DA2 / DA5 / DA7, `desktop-wpf-security-release.md` §5)
- [ ] Releases code-signed and the update feed HTTPS-only; no shell launch of untrusted strings, no `XamlReader` on untrusted input (DA1 / DA8, `desktop-wpf-security-release.md` §9–10)

**Smart contracts** (`contracts-solidity.md`)
- [ ] Privileged functions behind `Ownable2Step`/`AccessControl`, held by a multisig with a timelock on public chains; a stranger-rejected test for each (SC01, `contracts-solidity.md` §3, §5)
- [ ] Checks → effects → interactions, `nonReentrant` on calls out, `SafeERC20`, no spot prices or block randomness (SC03 / SC06 / SC08, `contracts-solidity.md` §3)
- [ ] Not upgradeable without a recorded reason; if UUPS, storage layout validated and `initialize` atomic (SC10, `contracts-solidity.md` §4)
- [ ] No private key anywhere in the repo, `.env` or CI; agent transactions only on a local chain (`contracts-solidity.md` §7)
- [ ] Backend acts only on finalized, self-fetched receipts; dApp simulates before writing and asks for exact approvals (`contracts-dapp.md` §8–9)

**Build, deploy & runtime** (`security-cicd-and-deploy.md`)
- [ ] No event data interpolated into pipeline shell steps; job token least-privilege; actions/workflows pinned to SHA (A03)
- [ ] Cloud auth via OIDC with repo+ref-scoped trust; no long-lived secret in CI; logs/artifacts secret-scanned (A03)
- [ ] Image runs non-root, base pinned by digest, no secrets in layers, scanned in CI (A03)
- [ ] App Service: Key Vault references, scoped managed identity, SCM/FTP basic auth off, HTTPS-only + TLS 1.3 minimum (1.2 only for a named client) (A02)
- [ ] `no-store` on dynamic/authed responses; inbound header/read timeout set; in-container proxy (if any) rejects CL+TE (A08 / A10)

**Verification** (`security-threat-model-and-tests.md`)
- [ ] Threat model present for boundary-crossing changes, each row with a mitigation location and a test
- [ ] The minimum security test set (§4 in `security-threat-model-and-tests.md`) exists for new owned resources and write endpoints

## 3. OWASP ID quick reference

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

| Mobile Top 10:2024 (`mobile-android.md` §11, `mobile-flutter-security-release.md` §12) | Desktop App Security Top 10:2021 (`desktop-wpf-security-release.md` §13) | Smart Contract Top 10:2026 (`contracts-solidity.md` §11) | IoT Top 10:2018 (`firmware-esp-idf.md` §11) |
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

Each finding is written as What / Why / Fix, worst first, as set out in §1. Every Why starts with its source: an OWASP ID, a house rule (`file.md` §N or Flags), or "Judgment". Non-security findings in the same review use the scale given there.
