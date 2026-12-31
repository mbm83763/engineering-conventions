# Security: CI/CD Pipeline, Secrets & Deployment

Security for everything outside the application code: the build pipeline,
the secrets it touches, the container image it produces, the Azure App
Service it runs on, and the edge in front of it. The house deploy model is a
container built in CI, pushed to a registry, and run on Azure App Service
behind Azure's managed front end. Entry point and consolidated checklist:
`security-owasp.md`. Maps to A03 (Software Supply Chain), A08 (Integrity),
API9 (Inventory), and ASVS 5.0 V13 (Configuration) / V15 (Secure Coding &
Architecture).

All tooling here runs locally or in CI against non-production targets. The
Environment Restrictions in `~/.claude/CLAUDE.md` apply in full: this agent
never deploys, pushes images, or creates/modifies/deletes shared cloud
resources. It flags and recommends; a human runs the release.

## Table of contents
1. [Pipeline integrity](#1-pipeline-integrity)
2. [Pipeline secrets](#2-pipeline-secrets)
3. [Container image](#3-container-image)
4. [Azure App Service](#4-azure-app-service)
5. [Edge & request smuggling](#5-edge--request-smuggling)

---

## 1. Pipeline integrity

- **Never interpolate event data into a shell step.** `${{ github.event.pull_request.title }}`, issue/PR bodies, branch names, and comment text are attacker-controlled. Expanding them inside a `run:` script is shell injection with the pipeline's privileges. Pass them through `env:` and reference the quoted variable (`"$TITLE"`), so the value is data, not script.
- **Least-privilege job tokens.** Set `permissions:` explicitly at workflow or job level; default to `contents: read` and grant only what a job needs. Never leave the default write-all token in place. (Azure DevOps: scope the job's `System.AccessToken` and service connections the same way.)
- **Fork / external PRs don't get secrets.** Workflows triggered by a fork's `pull_request` run untrusted code; don't expose secrets to them, and don't use `pull_request_target` to check out and build PR code with secrets in scope. Privileged post-merge work runs from the base branch, gated by review and environment approval.
- **Pin every third-party action and reusable workflow to a full commit SHA** (`uses: org/action@<sha>`), not a tag (`@v4`) or branch. A03 already requires this for actions and base images; restated here because the pipeline *is* the attack surface, and a moved tag is silent code execution.
- **Verify artifact integrity across stages.** An artifact produced by one job and consumed by another is an injection point: check a hash, or use an immutable store. Don't download and run a `workflow_run` artifact without validating its source.

**Flags:**
- `${{ github.event.* }}` (PR title/body, branch, comment) inside a `run:` script
- No `permissions:` block, or a write-scoped default token on a read-only job
- Secrets referenced in a fork-triggered workflow, or `pull_request_target` building PR code with secrets
- An action or reusable workflow pinned to a tag/branch instead of a SHA
- A build consuming an artifact or cache from another job with no integrity check

---

## 2. Pipeline secrets

- **OIDC over stored credentials.** Authenticate to Azure (and any cloud) with workload-identity federation / OIDC, not a long-lived service-principal secret or access key held in CI. There is then no standing credential in the pipeline to steal.
- **Pin the OIDC trust narrowly.** The federated-credential subject must match the specific repo **and** ref/environment, never `repo:org/*` or `ref:*`. A loose subject lets any branch — or a fork — assume the role. GitHub writes the subject in one of two forms, and the trust must use the one the repo sends:
  - Repos created after July 15, 2026, and older ones that opted in: owner and repo carry their numeric IDs, `repo:org@<owner-id>/app@<repo-id>:ref:refs/heads/main`. A deleted and re-registered name can't match it.
  - Older repos: `repo:org/app:ref:refs/heads/main`, `repo:org/app:environment:prod`.
- **No credential echoing.** `env` / `printenv` / reading `/proc/self/environ`, or base64/hex/reversing a secret before printing, all defeat log masking. Masking is a backstop, not the control.
- **Scan build logs and artifacts** for leaked secrets (`gitleaks`, `detect-secrets`) as a pipeline step. `security-errors-logging.md` §8 runs `gitleaks` at commit time; this covers what the build itself emits into logs and output.
- **Ephemeral runners.** Prefer runners destroyed after the job. A persistent self-hosted runner that keeps `.azure`, `.docker/config.json`, or a kubeconfig between jobs lets one build read another's credentials.
- **Sign or checksum caches** on shared runners. A poisoned dependency cache (`node_modules`, package cache) is code execution in the next job that restores it.

**Flags:**
- A long-lived cloud secret (`AZURE_CLIENT_SECRET`, static access key) in CI variables instead of OIDC
- An OIDC trust / federated-credential subject with `*` in the repo or ref
- `env` / `printenv` / manual encoding of a secret in a step
- Secret scanning absent from the pipeline; masking relied on alone
- A persistent self-hosted runner with no state cleanup between jobs

---

## 3. Container image

- **Run as non-root.** A `USER` directive drops to an unprivileged UID; no process owns root unless it genuinely must.
- **Minimal, pinned base image.** Distroless or slim, pinned by **digest** (`@sha256:…`), not a floating tag. Rebuild to pick up patches deliberately.
- **No secrets in layers.** Pass build-time secrets via BuildKit `--mount=type=secret`, never `ARG`/`ENV` or a `COPY`'d `.env` — layers are inspectable even after a later `rm`. Runtime config and secrets come from App Service settings / Key Vault, not baked into the image.
- **`.dockerignore` excludes `.git`, `.env`, local secrets, and test fixtures**, so a `COPY . .` can't pull them into the image or build context.
- **Multi-stage build:** build/test tooling and dev dependencies stay in an earlier stage; the final image carries only the runtime and the app.
- **Scan the built image** (`trivy image`, `grype`) in CI; fail the build on fixable criticals.

**Flags:**
- No `USER` directive (container runs as root)
- Base image on a tag (`:latest`, `:3.12`) rather than a digest
- A secret in an `ARG`/`ENV`, or a `.env`/key file `COPY`'d into the image
- Missing `.dockerignore`, or `COPY . .` with `.git`/secrets in the build context
- Build dependencies shipped in the final image (no multi-stage separation)
- No image scan step in the pipeline

---

## 4. Azure App Service

- **Secrets via Key Vault references**, not plaintext App Settings. The app reads them as env vars; the values live in Key Vault, reached through the app's managed identity.
- **Scope the managed identity** to exactly the resources it uses (this Key Vault, this storage account), not a broad subscription/resource-group role. Least privilege for the runtime identity.
- **Disable SCM/FTP basic auth.** Turn off `basicPublishingCredentials` for both `scm` and `ftp`; deploy via OIDC from CI, not a downloaded publish profile.
- **HTTPS-only on, minimum TLS 1.3 where every client supports it.** App Service supports a 1.3 minimum (`minTlsVersion: '1.3'`). Keep 1.2 only for a named client that needs it, and record the reason. `httpsOnly: true`; no plaintext listener. A 1.3 minimum doesn't by itself force post-quantum key exchange: the App Service front end picks the groups. Record what it offers in the crypto inventory (`security-post-quantum.md` §11).
- **Private networking where the app is internal.** VNet integration + private endpoints so the app and its backing services aren't publicly reachable when they don't need to be.
- **No debug/diagnostic endpoints or remote debugging** enabled in a non-local slot (A02).

**Flags:**
- A connection string or key as a plaintext App Setting instead of a Key Vault reference
- Managed identity with a broad role (Contributor/Owner at subscription or RG scope)
- SCM or FTP basic publishing credentials left enabled
- `httpsOnly` off, or minimum TLS below 1.2; a 1.2 minimum with no named client and recorded reason
- A public endpoint on a service that only needs internal reach

---

## 5. Edge & request smuggling

Azure App Service puts a single managed front end in front of the container,
so the classic front-end/back-end desync families (CL.TE, TE.CL, header
obfuscation, HTTP/2→1.1 downgrade) are handled at Azure's edge, not here.
The house footprint is small and mostly already covered:

- **`Cache-Control: no-store` on authenticated/dynamic responses** (already in `security-headers-rate-limits.md` §4), plus `Connection: close` on auth/session responses, so a poisoned response can't be served to the next request on a reused connection (client-side desync / cache poisoning).
- **An inbound header/read timeout at the app server** — Kestrel `RequestHeadersTimeout`, uvicorn/gunicorn timeouts, Node `server.headersTimeout` — so a slow or partial request can't desync or tie up a worker. Complements the *outbound* timeouts in A10.
- **Only if a container bundles its own reverse proxy** (e.g. nginx → gunicorn/uvicorn inside the image) is a front/back pair yours to defend: reject requests carrying both `Content-Length` and `Transfer-Encoding` (or multiple differing `Content-Length`), and strip hop-by-hop headers (`Transfer-Encoding`, `Connection`, `Upgrade`) before forwarding. Most App Service containers run the app server directly and don't need this.

**Flags:**
- Authenticated/dynamic responses cacheable (`no-store` missing)
- No inbound header/read timeout configured on the app server
- An in-container reverse proxy forwarding `Transfer-Encoding`/`Connection` unfiltered, or accepting both CL and TE
- Hand-rolled HTTP request parsing sitting behind the managed edge
