# Security: File Uploads & Untrusted Parsing

Load when the change accepts a file, or parses XML, documents, archives, CSV or spreadsheets that
came from outside, or exports a spreadsheet.

## Table of contents
- [3. File Uploads](#3-file-uploads)
- [10. Untrusted Parsing (XML/XXE, Archives, Spreadsheets)](#10-untrusted-parsing-xmlxxe-archives-spreadsheets)

---

## 3. File Uploads

- **Allow-list types** by extension **and** content (magic bytes). Never trust the client's `Content-Type` or filename.
- **Enforce size limits while streaming**, not after buffering the whole file. The server-level body limit (`security-web-api.md` API4) does that: give the upload route its own limit, a little above the file limit, because the default 1 MiB refuses the upload before the route runs.
- **Rename on store:** generated ID as the storage key. Keep the original filename only as sanitized display metadata.
- **Store outside the web root**, in private object storage. Serve through an authorized endpoint (A01) with `Content-Disposition: attachment`, the stored content type, and `X-Content-Type-Options: nosniff`.
- **Images:** re-encode server-side, which strips metadata and polyglot payloads. Cap pixel count against decompression bombs (`PIL.Image.MAX_IMAGE_PIXELS`).
- **SVG and HTML are script.** Reject them, or sanitize them and serve only as attachments.
- **Archives:** reject entries whose resolved path escapes the target (zip slip). Cap entry count and total uncompressed size.
- Run a malware scan where available; quarantine until it passes.

```python
MAX_BYTES = 5 * 1024 * 1024
SIGNATURES = {"application/pdf": b"%PDF-", "image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}

async def accept_upload(file: UploadFile) -> StoredFile:   # already on disk by now: the route's body limit capped it
    head = await file.read(8)
    content_type = next((ct for ct, sig in SIGNATURES.items() if head.startswith(sig)), None)
    if content_type is None:
        raise UnsupportedFileType()
    key, size = uuid4().hex, len(head)
    async with storage.writer(key) as out:          # writer deletes the partial object on exception
        await out.write(head)
        while chunk := await file.read(64 * 1024):
            size += len(chunk)
            if size > MAX_BYTES:
                raise FileTooLarge()
            await out.write(chunk)
    return StoredFile(key=key, content_type=content_type, size=size, display_name=safe_display_name(file.filename))

# archive extraction
base = target_dir.resolve()
for member in archive.infolist():
    dest = (base / member.filename).resolve()
    if not dest.is_relative_to(base):
        raise UnsafeArchive(member.filename)
```

**Flags:**
- Type decided by extension or `Content-Type` alone
- Whole upload buffered before the size check
- Original filename used as the storage path
- Uploads served inline from the app's origin, or from a public bucket
- SVG/HTML accepted and served inline
- Archive extraction with no path-escape check

## 10. Untrusted Parsing (XML/XXE, Archives, Spreadsheets)

Parsing an untrusted document is a trust boundary. Upload transport, type
allow-listing, storage, and archive path-safety are in §3 — this section is
the **parser layer**: how a format turns input into file read, SSRF, code
execution, or resource exhaustion. Maps to A05 (Injection), A08 (Integrity),
and API4 (Resource Consumption). ASVS 5.0 V5 is the depth reference.

### XML / XXE

- **Harden every XML parser on untrusted input**, including XML hidden inside other formats (SVG, DOCX/XLSX, SAML, SOAP). Disable DTD processing, external general and parameter entities, and XInclude at construction, and bound entity expansion (billion laughs).
- **Prefer JSON.** Accept XML only where a contract requires it.
- If the parser must resolve any URI, restrict schemes to an allow-list — no `file://`, `php://`, `jar://`, and no `http://` into private/metadata ranges (the SSRF rules in `security-integrations.md` A01 apply to entity fetches too).
- Generic parse errors only; never echo file contents or paths from a failed parse (`security-errors-logging.md` §6).

```python
# Python — defusedxml for any untrusted XML; forbids DTDs/entities by default
from defusedxml.ElementTree import fromstring
doc = fromstring(untrusted_bytes)                # raises on a DOCTYPE/entity

# lxml, when required: disable DTD, entities, and network at the parser
from lxml import etree
parser = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, dtd_validation=False)
```
```csharp
// .NET — DtdProcessing.Prohibit is the default on XmlReaderSettings since .NET Core; keep it, and null the resolver
var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersFromEntities = 1024 };
using var reader = XmlReader.Create(stream, settings);
```
```ts
// Node — avoid DTD-processing XML libraries on untrusted input. With fast-xml-parser,
// keep processEntities:false and do not enable DOCTYPE/entity support.
```
```go
// Go — encoding/xml never fetches external entities or processes DTDs, and rejects unknown
// entities while Decoder.Strict is true (the default). Keep Strict, never fill Decoder.Entity
// from input, and bound the size.
dec := xml.NewDecoder(io.LimitReader(r, 1<<20))
```

**Flags:**
- An XML parser on untrusted input at defaults (DTD / external entities enabled)
- SVG / DOCX / XLSX / SAML parsed without disabling entities
- A parser resolving `file://` / `http://` / `php://` entity URIs
- No bound on entity expansion (billion laughs)
- Parse errors echoing file contents or paths to the client

### Archives & decompression

- Path-escape (zip slip), entry-count, and uncompressed-size caps are in §3. Add here: cap **nesting depth** and total expansion ratio so a recursive/nested archive (zip bomb) can't exhaust disk or memory, and do the extraction under a bounded timeout, failing closed (A10).

### Spreadsheets / CSV (formula injection)

- **Neutralize formulas on export.** A user-derived cell beginning with `=`, `+`, `-`, `@`, tab, or CR is executed as a formula when the CSV/XLSX is opened in Excel/Sheets, which can exfiltrate data or run commands. Prefix such cells with `'` (or quote-wrap) on every user-derived cell of any file the app generates for download.
- This is **output encoding at the file sink** (A05), the same idea as HTML-escaping: input validation doesn't cover it, because a leading `=` is valid data.

```python
def csv_safe(value: str) -> str:
    return "'" + value if value and value[0] in ("=", "+", "-", "@", "\t", "\r") else value
```

**Flags:**
- A CSV/XLSX export built from user data without neutralizing leading `= + - @`
- Document/image converters (ImageMagick, LibreOffice, PDF) run on untrusted input without a sandbox or resource limits
- Decompression or parsing of untrusted input with no timeout or memory bound
