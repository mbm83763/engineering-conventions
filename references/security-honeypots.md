# Security: Honeypots & Decoys (optional)

Load only when a project uses decoy paths, credentials or records, or is deciding whether to.

## 12. Honeypots & Decoys

**Optional, for internet-facing backends.** Suggest it when planning one, and build it only if the project wants it. A decoy is something no real user or job has a reason to touch, so contact with it is a signal. It detects; it never replaces auth, ownership checks or rate limits (`security-headers-rate-limits.md` §5).

### Decoy paths (low confidence)

Bots probe these on every public host. One hit means little, so count them and don't alert on each one.

| Group | Common paths |
|---|---|
| Secrets and source control | `/.env`, `/.env.production`, `/.git/config`, `/.git/HEAD`, `/.svn/entries`, `/.aws/credentials`, `/.ssh/id_rsa`, `/.vscode/sftp.json` |
| WordPress and PHP | `/wp-login.php`, `/wp-admin`, `/wp-config.php`, `/xmlrpc.php`, `/phpinfo.php`, `/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php` |
| Database and server consoles | `/phpmyadmin`, `/pma`, `/adminer.php`, `/manager/html`, `/solr/admin`, `/server-status` |
| Framework debug pages | `/actuator/env`, `/actuator/heapdump`, `/_profiler`, `/telescope/requests`, `/elmah.axd`, `/trace.axd` |
| Backups and dumps | `/backup.zip`, `/backup.sql`, `/db.sql`, `/dump.sql` |
| Device exploits | `/cgi-bin/luci`, `/boaform/admin/formLogin`, `/HNAP1` |

- **Never a decoy:** a path the project or its platform serves, anything under `/.well-known/`, `/robots.txt`, `/favicon.ico`, health probes, Azure App Service's `/robots933456.txt`, or paths people type by guessing (`/admin`, `/login`). A test fails the build if the list overlaps the registered routes.
- **Response:** exactly what any unknown path returns. No fake content and no deliberate delay, which ties up your own connections.
- **Placement:** one middleware right after request context and before auth. With a WAF, Front Door or API Management in front, do it there instead; Function Apps always do.
- **Block on repetition, and only for a while.** Start at 5 hits in 10 minutes from one IP, then a 30-minute block that expires by itself. Never block permanently: mobile carriers and offices share IPs.
- **Enforce the block in the rate limiter (`security-headers-rate-limits.md` §5):** it already keys anonymous traffic by IP and signed-in traffic by identity, so signed-in users behind the same IP keep working. Blocked clients get the normal `429` with `Retry-After`.
- **Don't count requests with `Sec-Fetch-Site: cross-site`.** Otherwise any page that embeds a decoy URL as an image gets its visitors blocked.
- **Client IP** comes only from a known proxy (`security-headers-rate-limits.md` §5); group IPv6 by `/64`. Allow-list the load balancer, uptime monitors and approved scanners.
- **Counters and blocks live in the shared store.** If the store is down, let the request through and log a WARNING. This is a deliberate exception to failing closed (A10), because the block is an extra layer and not an access check.
- **Ship in detect-only mode first.** A setting switches blocking on, and off again in an incident.

### Decoy credentials and records (high confidence)

Nothing real uses these, so one hit is an incident.

| Decoy | Trips when |
|---|---|
| API key in the app's own key format | It's presented to the API |
| Account nobody uses | A login has the *correct* planted password. A wrong password is ordinary guessing (`security-headers-rate-limits.md` §5) |
| Record nobody opens | It's fetched by ID. Leave it out of lists, reports, billing and analytics |

- **No access, ever.** A decoy key or login gets the same generic `401` as a wrong one and never creates a session. A decoy record returns `404`.
- **Alert a person immediately** with `honeypot.decoy.used` (`security-errors-logging.md` §7), carrying the decoy's ID and never its value.
- **Then contain it.** Revoke the session that fetched a decoy record. For a leaked key or password, treat the place it was planted as compromised and rotate the real secrets kept there. Blocking the IP isn't enough.
- **The code holds no decoy values.** It loads decoy IDs and a SHA-256 hash of each decoy key through the secrets loader (`security-errors-logging.md` §8). Decoy account passwords go through normal password storage (`security-passwords-sessions.md` §1).
- **Real customer or financial data sets** need the data owner's approval before a decoy record goes in.

### Decoys and coding agents

- **Never commit a decoy value, or a comment that calls something a decoy.** The comment tips off whoever reads the repo, `gitleaks` blocks the value, and people learn to ignore scanner hits.
- **A person creates and plants decoys outside the repo**, on a host, in a secrets manager or on a wiki page. The agent writes the detection code and the steps. Tests generate their own values at run time.
- **Keep a restricted register outside the repo:** decoy ID, type, where it's planted, owner and date. The project docs name who owns the register, not where the decoys are.
- **An agent treats anything that looks like a secret as real.** It doesn't use, test, print or delete it, and doesn't decide by itself that it's a decoy. It tells the user the file and key name, and the user checks the register. A decoy reported as a leak costs a minute; a real leak dismissed as a decoy is a breach.

**Flags:**
- A permanent block, or a block after a single decoy-path hit
- A decoy path that a real route, health probe or platform check uses
- A decoy value, or a comment naming one, in the repo
- A decoy credential that grants any access, even read-only
- A secret-looking value dismissed as "probably a honeypot" without checking the register
