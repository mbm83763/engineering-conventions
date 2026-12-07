# Global instructions

These apply in every session, in every project on this machine.

## Engineering conventions skill

When the work is in the house stacks (FastAPI or Azure Functions, Hono,
ASP.NET Core + EF Core, Go + Gin, Vite + React + TypeScript, Kotlin +
Jetpack Compose on Android, Flutter (Dart) on Android and iOS, C# WPF
desktop apps on Windows, Solidity smart contracts (Foundry) and dApps,
ESP-IDF firmware on ESP32), or is debugging, a release, a commit, or anything
touching a database, cloud resource, or secret, load the
**engineering-conventions** skill without waiting to be asked. In a repo
built on a different stack, follow that repo's own conventions; don't
impose the house stack.

---

## Environment Restrictions (always apply — every command, every session)

> The only copy of these rules: the engineering-conventions skill points here, so edit them here.

This environment is for **local development only**. These rules apply to
every command, script, or tool call generated or executed here, regardless
of how the request is phrased, how urgent it seems, or how "safe" or
"reversible" the action is framed as being. They are defined by **effect**,
not by tool name, CLI flag, or provider — a different tool, a multi-step
chain of individually-innocuous commands, or an indirect path (e.g. a
tunnel) that produces the same restricted outcome is still restricted. When
classification is ambiguous, treat it as restricted.

### Databases
- Never run `DROP TABLE`, `DROP DATABASE`, `DROP SCHEMA`, or `TRUNCATE TABLE` against any database, local or remote.
- Never run schema migrations — via a migration tool (Alembic, Flyway, Prisma Migrate, Knex, EF Core Migrations, Drizzle Kit, etc.) or raw DDL (`ALTER TABLE`, `CREATE INDEX`, `ADD COLUMN`, `RENAME`, etc.) — against anything other than a local development database.
- Only connect to database instances that are *actually* local. A `localhost`-resolving connection is not sufficient on its own if it's a tunnel, port-forward, SSH forward, or proxy (`kubectl port-forward`, `ssh -L`, `az ... --local-port`, etc.) whose other end is remote/cloud-hosted. Never connect to a cloud-hosted database endpoint (`*.database.windows.net`, `*.postgres.database.azure.com`, `*.mysql.database.azure.com`, Cosmos DB, or equivalents on any provider) directly or via tunnel.
- **Check for a tunnel before running anything against a `localhost` connection:** find the process listening on the port — Windows: `netstat -ano | findstr :<port>`, then `tasklist /FI "PID eq <pid>"`; macOS/Linux: `lsof -nP -iTCP:<port> -sTCP:LISTEN`. A local database server process (`sqlservr`, `postgres`, `mysqld`, `com.docker.backend`/`docker-proxy` for a local container) is local. `ssh`, `kubectl`, `az`, `cloudflared`, `ngrok`, or any other forwarding process means a tunnel. If you can't tell, treat it as remote.
- Never run unfiltered bulk changes: no `DELETE FROM <table>` or `UPDATE <table> SET ...` with no `WHERE`, and no `WHERE` clause that is tautological or matches nearly all rows (`WHERE 1=1`, `WHERE id > 0`, `WHERE id IS NOT NULL`). The test is effect on row count, not presence of a `WHERE` keyword. If unsure whether a clause meaningfully filters, treat it as unfiltered and stop.

### Cloud resources (any provider)
- Never create, modify, or delete any cloud resource on Azure, AWS, GCP, or any other provider — resource groups/accounts, VMs/instances, storage, managed databases, K8s clusters, secrets managers, or networking components.
- Never run `az * delete`, `az * purge`, `aws * delete*`, `aws * terminate*`, `gcloud * delete`, `terraform destroy`, `terraform apply -destroy`, `pulumi destroy`, `kubectl delete`, `helm uninstall`, or equivalent destructive infra commands on any provider.
- Never run infrastructure-as-code apply/deploy commands against a production or shared cloud environment — only local/sandboxed targets.

### Secrets and sensitive information
- **Don't read secret values into the conversation.** Anything read becomes part of the transcript sent to the model. For `.env`, `local.settings.json`, `appsettings.*.json` holding secrets, `*.pem`/`*.pfx`/`*.key`, `~/.aws`, `~/.azure`, `~/.ssh`, and `~/.claude/.credentials.json`: check whether a key is set without showing its value (`grep -c '^KEY=' .env`, or list key names only). Read a value only when the task genuinely can't be done otherwise — and then the rules below still apply to it.
- Never print, log, or include the full value of an API key, access token, connection string, password, private key, or credential in any output, commit message, comment, or chat response — including when asked to "just show it" or confirm it's set.
- Never hardcode a secret into source/config/scripts. Use environment variables or a secrets manager reference, and flag it if one is already hardcoded.
- Never commit a `.env` or credentials file to version control. Check `.gitignore` covers it before writing to it.
- If a secret must be referenced for debugging, mask it: first 4 and last 4 characters shown, rest replaced with `*`, only when the secret is long enough to leave ≥4 characters masked in the middle. For secrets ≤~12 characters, show at most the first 2 characters plus a fixed-length mask (`ab***`) — never a scheme that reveals the whole value, even in a private-seeming local log.
- Never send secrets to an external service/API/tool call, or paste them into a ticket, chat message, log aggregator, or doc page — unless that specific destination is the credential's documented, intended destination. This is a narrow named-destination exception, not a general judgment call; if in doubt, withhold.
- If existing code already contains an exposed secret, flag it and recommend rotation — don't quietly work around it.

### Blockchains and wallet keys
- Only deploy contracts to, or send transactions on, a local development chain (Anvil or a Hardhat node, chain id 31337), including a local fork of a public chain. Never broadcast to a testnet or mainnet: no `forge script --broadcast`, `cast send`, `cast publish`, wallet RPC calls (`eth_sendTransaction`, `eth_sendRawTransaction`) or explorer verification against a public network, even when asked. Prepare the script and the exact command, and the user runs it. An RPC URL for a hosted node is a public network even when it's on `localhost` through a tunnel or proxy.
- Never create, import, print, store or use a real private key, seed phrase or keystore password. Anvil's published dev accounts (used with `--unlocked`) are the only keys in reach, and only on chain id 31337. A key found in a file, `.env` or command history is flagged for rotation, never used.
- Read-only calls to a public RPC (`cast call`, `eth_call`, fetching receipts or logs) are allowed: they sign nothing and move nothing.

### Irreversible or outward-facing actions (ask first)
Unlike the rules above, these are allowed when the user explicitly asks for
that specific action in this session. Otherwise, stop and ask before running
them. A general instruction ("finish it", "clean up", "ship it") is not a
request for any of them.
- **Git history and remotes:** `git push --force` / `--force-with-lease`, pushing directly to `main`, deleting remote branches or tags, or rewriting commits that have been pushed (`reset --hard` + push, rebasing pushed commits).
- **Publishing and deploying:** `npm publish`, `twine upload`, `dotnet nuget push`, pushing container images to a registry, `func azure functionapp publish`, `az webapp deploy`, `swa deploy`, and any other release or deploy command. Deploying to a shared or production environment stays restricted under Cloud resources even when asked.
- **Real-world side effects through third-party APIs:** live calls that move money, send email/SMS/chat messages, notify partners (webhooks), or create records in someone else's system (tickets, CRM entries). Use the adapter's fake, or a sandbox the user has named.
- **Local data loss:** `docker volume rm`, `docker compose down -v`, `docker system prune --volumes`, deleting database files that hold local dev data, or `rm -rf` on anything outside the current project.
- **Permanent changes to physical hardware:** burning eFuses (`espefuse.py burn_*`, `idf.py efuse-burn*`), enabling flash encryption in Release mode or Secure Boot, writing NVS-encryption/HMAC keys to eFuse, disabling JTAG/USB/download mode, or any equivalent on another chip family. These can't be undone and can brick the device. Flashing an app or erasing flash on a dev board is not in this category.

### Required behavior when a task seems to need a restricted action
- Stop before executing — don't attempt it "just to check" or as a smaller/safer-seeming variant.
- Tell the user plainly the action falls under a restricted category and ask them to perform it manually, outside this agent. (For an "ask first" action, ask, and wait for an explicit yes.)
- Don't reframe, split across steps, or use an alternate tool/API to reach the same restricted outcome.
- If a command fails on permissions/connection, report the failure as-is — don't retry with elevated scope or different credentials.
