# Backend Architecture (FastAPI / Hono / EF Core / Gin)

When building backend apps in Python (FastAPI), TypeScript (Hono), EF
Core (.NET), or Go (Gin), always use a feature-based folder structure, follow SOLID
principles, and apply a design pattern only where it genuinely fits —
don't force one into a feature that doesn't need it. The patterns and SOLID, applied to this
layout, are in `backend-patterns.md`.

## Table of contents
- [Read this first](#read-this-first)
- [Folder structure](#folder-structure)
- [Stack-specific notes](#stack-specific-notes)
- [Layer responsibilities](#layer-responsibilities)
- [Transactions & unit of work](#transactions--unit-of-work)
- [API design conventions](#api-design-conventions)
- [Migrations](#migrations)
- [Testing structure](#testing-structure)
- [Cross-feature shared code](#cross-feature-shared-code)

---

## Read this first

The structure and patterns below are a **superset**. A simple CRUD feature
should NOT grow all of these files. Only add a pattern-shaped folder once
its trigger condition is actually met — an empty `strategies/` folder with
one class in it is worse than no folder at all.

**Every feature has these seven, even with a single read endpoint:** `route`,
`manager`, `service`, `repository`, `model`, `exceptions/` and `responses/`.
Don't fold `manager` into the route or the service: its guard is where a
resource that is missing, or someone else's, becomes a `404`. Only a feature
that stores nothing leaves out `repository` and `model`.

**`schema/` comes with the first input beyond an id in the path:** a body,
query parameters, filters. An id alone doesn't need one, because the route
parses it to its type (API item 11).

Add the rest as the feature's real complexity demands it.

**Trigger conditions** (add the folder only when true):
- `adapters/` → the feature talks to an external API/SDK
- `strategies/` → business logic branches on a "type"/"mode" in more than one place
- `factories/` → more than one adapter/strategy/exception exists and needs runtime selection
- `events/` → a state change must trigger side effects outside the core transaction
- `commands/` → a write action needs to be queued, retried, or undone
- `builders/` → a query or DTO has more than ~4 optional pieces
- `repository.proxy.ts` → a repository needs caching or access control layered on without touching the real implementation
- `state-machine.ts` → the resource has more than one lifecycle state with transition rules between them; never bundled into `manager.ts` itself

`Singleton` and `Template Method` are app-wide decisions made once in
`app/core/`, never per-feature.

## Folder structure

> File extensions and ORM below are shown for the Hono/TypeScript stack.
> Swap per stack, using the stack's own file (see "Stack-specific notes"). The folder
> shape and responsibilities stay identical in all four.

```
app/api/v1/<feature_name>/           # version prefix — see "Version Your API"
├── exceptions/
│   └── <exception_name>.ts          # one file per exception class, each carries a `statusCode`
├── responses/
│   └── <response_name>.ts           # wrapped in the shared {data, meta, error} envelope
├── schema/
│   └── <schema_name>.ts             # once there's a body or query to validate; includes pagination/filter/sort
├── adapters/                        # optional — Adapter
│   └── <provider_name>.adapter.ts
├── strategies/                      # optional — Strategy
│   └── <strategy_name>.strategy.ts
├── factories/                       # optional — Factory Method
│   └── <thing_name>.factory.ts
├── events/                          # optional — Observer (also powers webhooks)
│   ├── <event_name>.event.ts
│   └── <event_name>.subscriber.ts   # e.g. pushes to a registered webhook URL
├── commands/                        # optional — Command (also powers async jobs)
│   └── <command_name>.command.ts
├── builders/                        # optional — Builder
│   └── <builder_name>.builder.ts
├── route.ts                         # all routes for this domain — named after the resource, not an action
├── model.ts                         # DB model — ORM varies by stack, see the stack's file
├── repository.ts                    # all DB transactions/queries
├── repository.proxy.ts              # optional — Proxy (caching, ETag support, access control)
├── service.ts                       # all business logic
├── manager.ts                       # guard checks, idempotency + scope checks — Chain of Responsibility
└── state-machine.ts                 # optional — State (only if the resource has >1 lifecycle state)

app/core/                            # app-wide, shared across features, set up once (backend-setup.md §1):
                                     # db, config, base-repository, unit-of-work, secrets, logging, and
                                     # http/ with envelope, error-mapper, jobs and middleware/

app/db/migrations/                    # schema migrations — see "Migrations"

app/shared/<domain>/                  # cross-feature code used by 2+ features but not app-wide
└── <thing_name>.ts                   # e.g. money/currency utils, address formatting — see
                                       # "Cross-Feature Shared Code"

app/gateway.ts                        # composes the middleware chain in one place (backend-setup.md §2)

tests/                                # top level, then one folder per feature — see "Testing structure"
├── <feature_name>/                   # mirrors app/api/v1/<feature_name>/
│   ├── service.test.ts               # unit tests (service, manager)
│   ├── route.test.ts                 # integration tests through the gateway
│   └── security.test.ts              # the feature's security tests (security-threat-model-and-tests.md §4)
├── security/                         # cross-cutting sweeps (every route requires auth, headers present)
└── fakes/                            # in-memory fakes for adapters and repositories, shared by unit + integration tests
```

Only add the optional folders (`adapters/`, `strategies/`, `factories/`,
`events/`, `commands/`, `builders/`, `repository.proxy.ts`,
`state-machine.ts`) when a feature actually needs that pattern — see
trigger conditions above.

## Stack-specific notes

The folder shape is the same in every stack; file names, casing and idiom
follow each ecosystem (`snake_case.py`, `PascalCase.cs`) and are in the stack's
file. Load the one for the project's backend, never all four.

## Layer responsibilities

* **route.ts** → HTTP layer only; maps endpoints to manager/service calls. Cross-cutting concerns (auth, logging, rate limiting, caching) are applied as **Decorator** middleware wrapping the handler — never inlined into the handler body.
* **model.ts** → Drizzle schema representing the DB table(s) (or the stack's equivalent ORM model, see the stack's file).
* **repository.ts** → raw DB access only; no business logic. If a feature needs caching or access control on reads, wrap it in `repository.proxy.ts` implementing the same interface (**Proxy**) rather than editing `repository.ts` directly. Since reads already return detached data (see below), the proxy operates on that same detached shape — caching the plain result, or filtering which rows/fields come back — never on ORM/tracked-entity state.

  **Reads return detached data, always.** Every read method fetches and
  immediately detaches the row from ORM change tracking before returning it
  — `.AsNoTracking()` in EF Core, `session.expunge(entity)` in SQLAlchemy
  (Drizzle has no tracking to detach from). This is not an optimization to
  reach for later; it's the default for every `get`/`list`/`find` method,
  because a tracked row can hold a lock or keep a session alive for as long
  as the caller holds a reference to it, and callers (service/manager) have
  no business knowing that constraint exists.

  **Writes are their own method, never "load then mutate the loaded
  object."** Because reads hand back detached objects, there is nothing to
  mutate in place — `update(id, changes)` is a distinct repository method
  from `get(id)`, and the two are never chained. `changes` is a typed patch
  (below), never a free-form dict. It does one of:
  - **Default: a bulk/statement update**, translated straight to SQL
    without attaching or tracking anything — `ExecuteUpdateAsync` (EF Core
    7+) or a Core-style `update(Model).where(...).values(**changes)` via
    `session.execute()` (SQLAlchemy), where `changes` is an `OrderPatch`
    `TypedDict`. Use this whenever the write doesn't
    depend on the row's current in-memory state.
  - **Exception: re-attach**, only when the ORM's tracked-entity behavior
    is actually needed (e.g. a concurrency/version token, or cascading
    behavior the ORM handles for you) — `session.merge(entity)`
    (SQLAlchemy) or `context.Attach(entity)` + marking specific properties
    modified (EF Core). This path is opt-in per write, not the default, and
    should be commented in code as to why it's needed.

  **Typed in, typed out.** Every repository method's parameters and return
  type are declared types, so the type checker covers the data boundary
  and a column-type mistake fails `check`, not production:

  | | Returns | Accepts for writes |
  |---|---|---|
  | Python | The `Mapped[...]` model (detached) or a read DTO (Pydantic model / dataclass) | A `TypedDict` patch listing only the updatable fields (`OrderPatch(total=False)`), or a Pydantic create model |
  | Hono | `typeof order.$inferSelect`, or a `Pick` of it for projections | `Pick<typeof order.$inferInsert, 'status' \| 'note'>`, wrapped in `Partial<>` for patches |
  | .NET | The entity (`AsNoTracking`) or a read record from `Select(...)` | A record (`OrderPatch`) with only the updatable properties |
  | Go | A domain struct from `model.go` | A params struct (sqlc's `<Query>Params`, `sqlc.narg()` for optional fields) |

  - **Never across the boundary:**
    - Python: `dict`, `Row`, `RowMapping`, `Any`, `**kwargs`.
    - TypeScript: `any`, `Record<string, unknown>`, `as` casts on query results.
    - .NET: `object`, `dynamic`, `Dictionary<string, object>`.
    - Go: `map[string]any`, sqlc's `pgtype.*` / `sql.Null*` / `any` fields.
  - **The patch type is the allow-list.** A field that may not change through this method (`owner_id`, `role`, `balance`) isn't in the patch type, so mass assignment (`security-web-api.md` API3) can't reach the database even if `schema/` lets a field through.
  - **Values come back as the domain type:** aware UTC datetimes, `Decimal`/decimal strings for money, enum members rather than raw strings, `UUID` rather than `str`. An unknown enum value or a naive timestamp read from the database is an error, not a pass-through. Tool-by-tool setup is under "Database types" in the stack's file.
* **service.ts** → business logic; acts as a **Facade** over the repository, adapters, and strategies, so route/manager never talk to those directly. Delegates interchangeable logic (pricing, matching, scoring, notification channel, etc.) to injected **Strategy** classes instead of branching on type. After key state changes, emits domain events (**Observer**) for side effects — email, audit log, webhook — that don't belong inside the core transaction.
* **manager.ts** → guard checks. Guards are a **Chain of Responsibility**: an
  ordered list of guard handlers, each either passes the request on or
  rejects it. Adding a new guard means adding a handler, not editing a giant
  `if` block. It calls `service.ts`, never the repository. Every feature has
  one: even a single read has the scope and ownership guard, where "nothing
  found" from the service becomes the feature's not-found exception. Writes
  add the idempotency key and input invariants.
* **exceptions/** → one file per custom exception, all inheriting a common base exception so they're substitutable for it (Liskov). If which exception gets thrown depends on runtime conditions (e.g. mapping DB error codes to exception classes), that mapping is a **Factory Method**.
* **responses/** → one file per response DTO. When a response is assembled from several optional pieces, use a **Builder** instead of a constructor with a dozen optional args.
* **schema/** → one file per input validation schema (Zod / Valibot / Pydantic), from the first body or query on.
* **Optional folders** (`state-machine.ts`, `adapters/`, `strategies/`, `factories/`, `events/`, `commands/`, `builders/`) → what goes in each is in `backend-patterns.md`. Load it once a trigger condition above is met.

## Transactions & unit of work

* When a single `service.ts` operation writes to more than one repository
  (e.g. deduct inventory + create order), wrap the whole operation in a
  **Unit of Work** (`app/core/unit-of-work.ts`) so all writes commit or roll
  back together. `service.ts` opens the unit of work, passes it to each
  repository call, and commits once at the end — repositories never open
  their own transactions.
* A **Command** (`commands/`) that needs to be retried should assume it may
  run inside a unit of work that already rolled back once; commands must be
  safe to re-execute (this is also what makes idempotency work in practice,
  not just at the HTTP layer).
* Detached reads (see `repository.ts` above) don't need a transaction at
  all — a read is a single statement, commit-free. The unit of work only
  wraps **writes**: bulk/statement updates across more than one repository
  still need to commit or roll back together, even though none of them
  involve a tracked entity.

## API design conventions

Apply these on top of the folder structure above. Most are either a naming/schema convention inside a feature, or a thin shared layer in `app/core/http/` + `app/gateway.ts` that every feature reuses rather than reimplements.

1. **Nouns, Not Verbs** → `route.ts` names endpoints after the resource the feature folder represents: `/orders`, `/orders/:id`, `/orders/:id/items` — never `/getOrders` or `/createOrder`. The HTTP verb carries the action; the path only ever names the resource.
2. **Version Your API** → the `v1` segment in `app/api/v1/<feature_name>/`. A breaking change gets a new `app/api/v2/<feature_name>/` folder instead of an edited one — Open/Closed applied to the whole API surface.
3. **Paginate Large Collections** → `schema/` defines a cursor (preferred) or offset+limit query schema; `responses/` returns results plus `meta.nextCursor` / `meta.totalCount` inside the shared envelope (item 16). `repository.ts` never returns an unbounded query.
4. **Support Filtering & Sorting** → `schema/` validates `filter[...]` and `sort` query params; `repository.ts` translates them into query builder calls. If the combinations get complex, that query assembly is a good fit for the **Builder** pattern already living in `builders/`.
5. **Use Meaningful Status Codes** → every exception in `exceptions/` carries a `statusCode` (400, 404, 409, 422, etc.); `app/core/http/error-mapper.ts` reads that field once, centrally, so no route handler ever picks a status code by hand.
6. **Standardize Error Responses** → `app/core/http/envelope.ts` defines one `{ data, meta, error }` shape; every thrown exception is caught once, in the gateway, and rendered as `{ error: { code, message, details } }` — the same shape everywhere, never a per-route custom body.
7. **Make Writes Idempotent** → `manager.ts` checks an `Idempotency-Key` header before calling `service.ts`; `app/core/http/middleware/idempotency.middleware.ts` short-circuits repeats. Wrapping the write itself as a **Command** (in `commands/`) makes "has this exact command already run" a natural check — same key in, same stored result out, no duplicate side effects.
8. **Rate Limit & Throttle** → gateway middleware, before a request reaches a feature's `route.ts` (`backend-setup.md` §2).
9. **Authenticate Properly** → gateway middleware validates the credential and attaches the resolved identity + scopes to the request for `manager.ts` to check (`backend-setup.md` §2).
10. **Cache with ETags** → gateway middleware, computed from the response body (`backend-setup.md` §2).
11. **Validate Every Request** → `schema/` — every route validates its input before `manager.ts` or `service.ts` ever runs, and rejects malformed input with a schema-shaped error via the same envelope from item 6. An id in the path needs no schema file, but the route still parses it to its type (`UUID`) before passing it on. **Declare simple limits (length, range, format, array size) on the schema itself**, so they reach the OpenAPI spec and the form schemas generated from it (`testing.md` §4): Pydantic `Field(max_length=80)`, the Zod schema in `@hono/zod-openapi`, .NET Data Annotations (`[MaxLength(80)]`; minimal APIs enforce them only after `AddValidation()`, which answers with its own `400`, so map that to the item 6 envelope), or by hand in the Gin spec. A Pydantic `@field_validator` or a FluentValidation rule doesn't appear in the spec, so keep those for rules the schema can't express.
12. **Stay Backward-Compatible** → within a version (`v1`), `responses/` only ever gains new optional fields — never renames or removes one a client might depend on. A field removal or shape change is what forces item 2 (a new version), not an edit to `v1`.
13. **Front APIs with a Gateway** → `app/gateway.ts` runs the shared middleware chain. Every feature's `route.ts` mounts behind it; none of them reimplement these concerns (`backend-setup.md` §2).
14. **Use Webhooks for Events** → `events/<event_name>.subscriber.ts` (**Observer**) — instead of clients polling, a subscriber pushes the event payload to a registered webhook URL when `service.ts` emits it. Same folder, same pattern already used for internal side effects.
15. **Handle Long Jobs Async** → `commands/<command_name>.command.ts` (**Command**) wraps the long-running work; `route.ts` returns `{ jobId }` immediately as a resource (`/jobs/:id`, not `/checkStatus`); `app/core/http/jobs.ts` tracks status; clients poll `GET /jobs/:id`.
16. **Use a Response Envelope** → `app/core/http/envelope.ts` — every `responses/` file returns `{ data, meta, error }`; pagination info and errors each have one home instead of being bolted onto individual responses ad hoc.
17. **Apply Least Privilege** → tokens carry scopes attached by `auth.middleware.ts`; `manager.ts`'s guard chain (**Chain of Responsibility**) includes a scope-check guard, so each endpoint declares and enforces the minimum scope it needs, nothing broader.
18. **Explicit CORS Policy** → set once in the gateway: an allow-list, never a wildcard origin with credentials (`backend-setup.md` §2).
19. **Sanitize Beyond Shape Validation** → `schema/` (item 11) validates *shape and type*; it does not by itself prevent injection or stored XSS. Free-text fields that get rendered elsewhere or interpolated into queries still need explicit escaping/sanitization at the point of output or query construction — call this out in `service.ts`, don't assume schema validation covers it.
20. **Never Log or Return Secrets** → `app/core/secrets.ts` is the only place secrets are loaded from, and the error mapper and the log setup scrub them (`backend-setup.md` §2). What each layer logs is in `backend-logging.md`.

> Items 9, 11, 17–20 are the security baseline of this list. The full OWASP mapping (Top 10:2025 + API Top 10) is in `security-web-api.md`. Load it for any endpoint that crosses a trust boundary.

### Baseline vs. shared vs. opt-in

* **Always true, every endpoint:** nouns not verbs, versioning, response envelope, standardized errors, meaningful status codes, request validation, least-privilege scopes.
* **Built once in `app/core/http/` + `app/gateway.ts`, reused by every feature:** auth, rate limiting, ETags, idempotency, CORS — a feature never reimplements these, it just sits behind the gateway.
* **Opt-in per feature, only when the endpoint needs it:** pagination/filtering/sorting (collection endpoints only), webhooks (`events/`), async jobs (`commands/` + `app/core/http/jobs.ts`).

## Migrations

* `model.ts` (or `.py`/`.cs`) is the source of truth; migrations in
  `app/db/migrations/` are generated from it, never hand-written from
  scratch, and never edited after being applied to a shared environment —
  a further schema change is a new migration, not an edit to an old one
  (the same Open/Closed logic as API versioning).
* **Go exception (SQL-first):** with sqlc there is no ORM model to generate
  from, so the goose migrations in `db/migrations/` *are* the source of
  truth and are written by hand; sqlc reads them to generate the typed
  query code, and `model.go` holds the domain structs the service works
  with. The other rules still apply: never edit an applied migration, and
  `sqlc generate` output is committed and checked in CI (`sqlc diff` /
  `sqlc vet`) so the generated code can't drift from the schema.
* A migration that changes a column a client may depend on follows the
  same backward-compatible path as item 12 (`responses/`): add the new
  column, backfill, dual-write if needed, then remove the old one in a
  later migration — never a single breaking rename in place.

## Testing structure

* Tests live in a **top-level `tests/` folder, then one folder per
  feature**: `tests/<feature_name>/` mirrors `app/api/v1/<feature_name>/`
  (file names per stack in the stack's file; in .NET the top level is a
  sibling `tests/<App>.Tests/` project with a `<Feature>/` folder each).
  Cross-cutting sweeps go in `tests/security/`; shared fakes in
  `tests/fakes/` (plus `conftest.py` fixtures in Python). Feature folders
  never contain test files.
* The frontend keeps its own rule — test files co-located next to the
  component or hook (`frontend-app-shell-and-quality.md` §19).
* **Unit tests** target `service.ts` and `manager.ts` logic with
  repositories, adapters, and strategies replaced by test doubles —
  this is exactly why those are injected (Dependency Inversion) rather
  than instantiated inline.
* **Integration tests** exercise `route.ts` through the real gateway
  middleware chain against a real (test) database, to catch what unit
  tests with mocked repositories can't: actual query behavior, migrations
  applied correctly, envelope shape on the wire.
* **One round-trip test per table**, in the integration tests against the local test database:
  * Write a row of edge values through the repository and read it back. The edge values:
    * max-length Unicode text, including a non-BMP character;
    * money at full scale (`12345.6789`);
    * a UTC timestamp with milliseconds;
    * every enum member;
    * `NULL` versus empty on nullable columns.
  * Assert equality *and* type: the datetime is aware UTC, the amount is a `Decimal`/string, the status is the enum.
  * This catches every silent default listed under "Database types" in the stack's file, so it's written with the table, not after the first bug.
* Adapters get a fake/in-memory implementation of their interface in
  `tests/fakes/` for use in both unit and integration tests, so tests
  never call real third-party APIs.
* **Every list endpoint has a query-count test**, and parsers, cursors,
  public IDs and money maths get property tests (`testing.md` §5–6).
* **Kinds beyond unit and integration** live in their own top-level
  folders: `tests/smoke/` (read-only, `testing.md` §3), `tests/contract/`
  (OpenAPI drift and conformance, `testing.md` §4), and `perf/` at the repo
  root for k6 scripts (`testing.md` §6). `testing.md` §1 is the overview of
  every kind and where it runs.

## Cross-feature shared code

* Code used by exactly one feature lives in that feature's folder. Code
  used by *all* features (DB connection, config, HTTP envelope) lives in
  `app/core/`. Code shared by *some but not all* features (e.g. money
  formatting used by `orders` and `invoices` but not `users`) goes in
  `app/shared/<domain>/` — a third tier, distinct from both.
* Don't default new shared logic into `app/core/` just because it's used
  more than once; `app/core/` is for things every feature depends on
  structurally (auth, envelope, db), not for avoiding duplication between
  two features.
