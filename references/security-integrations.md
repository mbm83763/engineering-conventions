# Security: Outbound Calls, Webhooks & Untrusted Data

Load when the change calls another service, fetches a URL that came from input, sends or receives a
webhook, or deserializes anything but JSON. XML, archives, CSV and uploads are in
`security-uploads-parsing.md`. For a review, the Flags are in `backend-flags.md` §4.

Code samples are sketches of the *pattern*: names like `deliveries` and `AccountSnapshot` stand for the
project's own types.

## Table of contents
- [A01 SSRF (API7)](#a01-ssrf-api7)
- [A08 Software or Data Integrity Failures](#a08-software-or-data-integrity-failures)
- [A10 Timeouts and retries](#a10-timeouts-and-retries)
- [API10 Unsafe Consumption of APIs](#api10-unsafe-consumption-of-apis)

---

## A01 SSRF (API7)

Any outbound request whose URL or host comes from input (webhook registration in API item 14, URL previews, fetch-by-URL imports) goes through an adapter that does all of the following:
- allow-lists the scheme (`https`) and the hosts
- resolves DNS and rejects private, loopback, link-local, and metadata ranges
- disables redirects, or re-validates every hop

```python
ALLOWED_HOSTS = frozenset({"hooks.partner.example"})

def validate_outbound_url(url: str) -> str:
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in ALLOWED_HOSTS:
        raise OutboundUrlRejected(url)
    for *_, sockaddr in socket.getaddrinfo(parts.hostname, parts.port or 443):
        ip = ipaddress.ip_address(sockaddr[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise OutboundUrlRejected(url)
    return url

# then: httpx.AsyncClient(follow_redirects=False, timeout=10.0)
```
Validate-then-connect leaves a DNS-rebinding window. Where the threat is real (user-registered webhook URLs), connect to the IP you validated, or send egress through a proxy that enforces the same rules.

## A08 Software or Data Integrity Failures

- **Inbound webhooks/callbacks:** before acting on the payload, verify the HMAC signature over the **raw** body (constant-time), require a timestamp within a short window (≤5 min), and reject delivery IDs already seen. A missing or malformed header is a rejection, not a 500.
- **No unsafe deserializers** on untrusted data (table below).
- **Frontend third-party scripts** are pinned with Subresource Integrity, or self-hosted.
- **Artifacts the app consumes** (plugins, model files, data bundles) come from a trusted source with an integrity check.

```python
async def receive_webhook(request: Request) -> None:
    body = await request.body()  # raw bytes, not re-serialized JSON
    ts, sig = request.headers.get("X-Timestamp", ""), request.headers.get("X-Signature", "")
    try:
        age = abs(time.time() - int(ts))
    except (ValueError, OverflowError):  # missing, not a number, or absurdly large
        raise WebhookRejected("timestamp") from None
    if age > 300:
        raise WebhookRejected("stale")
    key = settings.webhook_secret.get_secret_value().encode()  # a SecretStr: hmac takes bytes
    expected = hmac.new(key, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), sig.encode()):  # bytes: a non-ASCII str raises TypeError
        raise WebhookRejected("signature")
    try:
        event = WebhookEvent.model_validate_json(body)
    except ValidationError:
        raise WebhookRejected("payload") from None
    if not await deliveries.mark_seen(event.delivery_id):  # unique insert; False if already present
        return  # replay — acknowledge, don't reprocess
```
| Unsafe on untrusted input | Use instead |
|---|---|
| `pickle`, `shelve`, `marshal`, `yaml.load` | JSON + Pydantic; `yaml.safe_load` |
| `node-serialize`, `eval`-based parsers | `JSON.parse` + Zod |
| `BinaryFormatter`, Json.NET `TypeNameHandling.All/Auto`, `NetDataContractSerializer` | `System.Text.Json` into concrete DTOs |
| Go `encoding/gob` from untrusted sources; decoding into `map[string]any` and type-switching on it | `encoding/json` into concrete structs, unknown fields rejected |

## A10 Timeouts and retries

Every outbound call has a timeout. Retries are capped, use backoff, and only cover idempotent operations.

- **Python:** `httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=3.0))`
- **TypeScript:** `fetch(url, { signal: AbortSignal.timeout(10_000) })` / axios `timeout`
- **.NET:** `HttpClient.Timeout` + `AddStandardResilienceHandler()`

## API10 Unsafe Consumption of APIs

Third-party responses are untrusted input: validate their shape in the adapter, before `service.ts` sees
them, and fail closed on unexpected values. Encode any input placed in an outbound URL path.

```python
class CoreBankingAdapter:
    async def get_account(self, account_id: str) -> AccountSnapshot:
        resp = await self.client.get(f"/accounts/{quote(account_id, safe='')}", timeout=10.0)
        resp.raise_for_status()
        return AccountSnapshot.model_validate(resp.json())  # unexpected shape → ValidationError, not a silent dict
```
