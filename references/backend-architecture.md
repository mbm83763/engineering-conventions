# Backend Architecture (FastAPI / Hono / EF Core / Gin)

When building backend apps in Python (FastAPI), TypeScript (Hono), EF
Core (.NET), or Go (Gin), always use a feature-based folder structure, follow SOLID
principles, and apply the design patterns below where they genuinely fit —
don't force a pattern into a feature that doesn't need it.

## Table of contents
1. [Read this first](#read-this-first)
2. [Folder structure](#folder-structure)
3. [Stack-specific notes](#stack-specific-notes)
4. [Layer responsibilities](#layer-responsibilities)
   - [Patterns outside the feature folder](#patterns-that-live-outside-the-feature-folder)
5. [SOLID principles](#solid-principles)
6. [Transactions & unit of work](#transactions--unit-of-work)
7. [API design conventions](#api-design-conventions)
8. [Migrations](#migrations)
9. [Testing structure](#testing-structure)
10. [Cross-feature shared code](#cross-feature-shared-code)
11. [Guidance on applying patterns](#guidance-on-applying-patterns)

---

## Read this first

The structure and patterns below are a **superset**. A simple CRUD feature
should NOT grow all of these files. Only add a pattern-shaped folder once
its trigger condition is actually met — an empty `strategies/` folder with
one class in it is worse than no folder at all. When in doubt, start with
the eight core files only (`route`, `model`, `repository`, `service`,
`manager`, `exceptions/`, `responses/`, `schema/`) and add the rest
incrementally as the feature's real complexity demands it.

**Trigger conditions** (add the folder only when true):
- `adapters/` → the feature talks to an external API/SDK
- `strategies/` → business logic branches on a "type"/"mode" in more than one place
- `factories/` → more than one adapter/strategy/exception exists and needs runtime selection
- `events/` → a state change must trigger side effects outside the core transaction
- `commands/` → a write action needs to be queued, retried, or undone
- `builders/` → a query or DTO has more than ~4 optional pieces
- `repository.proxy.ts` → a repository needs caching or access control layered on without touching the real implementation
- `state-machine.ts` → the resource has more than one lifecycle state with transition rules between them

`Singleton` and `Template Method` are app-wide decisions made once in
`app/core/`, never per-feature.

## Folder structure

> File extensions and ORM below are shown for the Hono/TypeScript stack.
> Swap per stack — see "Stack-Specific Notes" — but the folder shape and
> responsibilities stay identical across all three.

```
app/api/v1/<feature_name>/           # version prefix — see "Version Your API"
├── exceptions/
│   └── <exception_name>.ts          # one file per exception class, each carries a `statusCode`
├── responses/
│   └── <response_name>.ts           # wrapped in the shared {data, meta, error} envelope
├── schema/
│   └── <schema_name>.ts             # includes pagination/filter/sort query schemas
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
├── model.ts                         # DB model — ORM varies by stack, see Stack-Specific Notes
├── repository.ts                    # all DB transactions/queries
├── repository.proxy.ts              # optional — Proxy (caching, ETag support, access control)
├── service.ts                       # all business logic
├── manager.ts                       # guard checks, idempotency + scope checks — Chain of Responsibility
└── state-machine.ts                 # optional — State (only if the resource has >1 lifecycle state)

app/core/                            # app-wide, shared across features
├── db.ts                            # Singleton — one connection pool/client
├── config.ts                        # Singleton — one loaded config instance
├── base-repository.ts               # Template Method — fixed CRUD skeleton
├── base-service.ts                  # Template Method — fixed execution skeleton
├── unit-of-work.ts                  # transaction boundary spanning >1 repository (see "Transactions")
├── secrets.ts                       # loads secrets from env/vault — never hardcoded, never logged
├── logging.ts                       # Singleton — one logging setup: format, level, scrubbing, request context (see backend-logging.md)
└── http/                            # app-wide API conventions
    ├── envelope.ts                  # the {data, meta, error} shape every response uses
    ├── error-mapper.ts              # maps exception classes → HTTP status codes
    ├── jobs.ts                      # job-status table/repository for async long-running work
    └── middleware/                  # Decorator — each middleware adds one behavior, chained in order
        ├── request-context.middleware.ts # first in the chain after CORS — request ID + http.request.completed log
        ├── auth.middleware.ts       # OAuth2 / signed API key check, enforces token scope
        ├── rate-limit.middleware.ts # per-client request limits
        ├── etag.middleware.ts       # conditional GET / 304 support
        ├── idempotency.middleware.ts # dedupes writes by Idempotency-Key header
        └── cors.middleware.ts       # explicit allow-list of origins/methods, never `*` with credentials

app/db/migrations/                    # schema migrations — see "Migrations"

app/shared/<domain>/                  # cross-feature code used by 2+ features but not app-wide
└── <thing_name>.ts                   # e.g. money/currency utils, address formatting — see
                                       # "Cross-Feature Shared Code"

app/gateway.ts                        # Facade + Chain of Responsibility — composes the middleware
                                       # chain (CORS → request context → auth → rate limit → idempotency → route) in one place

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

| Concern                        | FastAPI (Python)                                            | Hono (TypeScript)                                               | EF Core (.NET)                                        | Gin (Go)                                              |
|---------------------------------|---------------------------------------------------------------|----------------------------------------------------------------|------------------------------------------------------------|------------------------------------------------------------|
| File extension                  | `.py`                                                          | `.ts`                                                           | `.cs`                                                     | `.go` (`snake_case.go` files; sub-folders are their own packages) |
| Root folders                    | `app/`                                                         | `app/` (or `src/app/`)                                          | project root                                              | `internal/` replaces `app/` (`internal/api/v1/<feature>/`, `internal/core/`, `internal/gateway.go`); entry point `cmd/server/main.go` |
| `model` file                    | SQLAlchemy model or SQLModel class                             | Drizzle ORM schema                                              | EF Core entity class + `DbSet<T>` on `DbContext`          | Domain structs in `model.go`; the SQL schema lives in migrations and **sqlc** generates typed queries from it (see Go notes) |
| `schema/`                       | Pydantic models                                                | Zod / Valibot schemas                                           | FluentValidation / Data Annotations                       | Request structs with `binding:` tags (`go-playground/validator`), `DisallowUnknownFields` on the JSON decoder |
| `repository` file                | SQLAlchemy session queries                                     | Drizzle query builder                                           | EF Core `DbContext` LINQ queries                          | An interface + an implementation wrapping sqlc's `Queries`; takes a `DBTX` (db or tx) so a unit of work can pass a transaction |
| Migrations                      | Alembic                                                        | Drizzle Kit                                                     | EF Core Migrations (`dotnet ef migrations`)               | goose (`db/migrations/*.sql`, `-- +goose Up/Down`) — the SQL is the source of truth (see Go notes) |
| Dependency injection            | FastAPI's `Depends()`                                          | manual constructor injection or a lightweight DI container      | built-in ASP.NET Core DI container                        | Manual constructor injection (`NewService(repo Repository) *Service`), wired once in `cmd/server/main.go`; no DI framework |
| Exceptions                      | Classes extending a base exception                             | Classes extending a base error                                  | Classes extending a base exception                        | Error types implementing `core.DomainError` (`StatusCode() int`, `Code() string`); returned, never `panic`ked; mapped with `errors.As` |
| `manager` naming convention      | `manager.py`                                                   | `manager.ts`                                                    | `Manager.cs`                                              | `manager.go` (guard methods `AssertX`)                    |
| `repository.proxy` naming        | `repository_proxy.py`                                          | `repository.proxy.ts`                                           | `RepositoryProxy.cs` (or `Cached<Name>Repository.cs`)     | `repository_proxy.go`                                     |
| `state-machine` naming           | `state_machine.py`                                             | `state-machine.ts`                                              | `StateMachine.cs`                                         | `state_machine.go`                                        |
| Middleware order                 | **Reversed**: Starlette runs the **last**-registered middleware **first** (outermost). Register the chain bottom-up: route-side middleware first, then `RequestContextMiddleware`, then `CORSMiddleware` **last** | Registration order = execution order: `app.use(...)` calls run top to bottom; `cors()` first | Registration order = execution order: `app.Use...` calls run top to bottom; `UseCors` where the ASP.NET Core docs put it (after `UseRouting`, before `UseAuthentication`) | Registration order = execution order: `r.Use(...)` calls run top to bottom; `cors.New(...)` first; use `gin.New()`, never `gin.Default()` (its logger and recovery replace ours) |
| Tests                            | `tests/<feature_name>/test_*.py`, pytest                       | `tests/<feature_name>/*.test.ts`, Vitest                       | `tests/<App>.Tests/<Feature>/*Tests.cs`, xUnit            | `tests/<feature_name>/*_test.go` (external test packages using the exported API), `testing` + `httptest` through the real gateway |
| Hosting variant                  | **Azure Functions** instead of FastAPI → `backend-function-apps.md` | —                                                          | —                                                         | —                                                         |

```python
# FastAPI gateway — written bottom-up so it executes top-down:
# CORS → request_context → body limit → auth → rate_limit → idempotency → route
app.add_middleware(IdempotencyMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(AuthMiddleware)
app.add_middleware(BodyLimitMiddleware)       # security-web-api.md API4
app.add_middleware(RequestContextMiddleware)  # backend-logging.md §5
app.add_middleware(CORSMiddleware, ...)       # registered last = runs first (API item 18)
```

**CORS goes outside any middleware that writes its own reply** (request context's 413 or 500, a rate limit's 429): a reply written before CORS runs carries no CORS headers, and the browser hides it from the page.

Naming convention, casing, and language idiom follow each ecosystem's norms
(e.g. `snake_case.py` files, `PascalCase.cs` classes) even though the folder
*shape* stays identical.

### Go (Gin) notes

```go
// internal/gateway.go — registration order = execution order:
// CORS → request context → recovery → auth → rate limit → idempotency → route
func NewGateway(deps Deps) *gin.Engine {
    r := gin.New()                               // not gin.Default()
    r.Use(cors.New(deps.CORS))                   // first: gin-contrib/cors sets headers before the rest run (API item 18)
    r.Use(middleware.RequestContext(deps.Log))   // request_id + http.request.completed
    r.Use(middleware.Recovery(deps.Log))         // panic → error.unhandled → 500 envelope
    r.Use(middleware.ErrorMapper())              // reads c.Errors once, renders the envelope
    v1 := r.Group("/api/v1")
    v1.Use(middleware.Auth(deps.Tokens), middleware.RateLimit(deps.Limiter))
    orders.Mount(v1, deps.Orders)                // each feature's route.go exposes Mount
    return r
}
```

- **Packages:** a feature is one package (`orders`) holding `route.go`, `model.go`, `repository.go`, `service.go`, `manager.go`; `exceptions/`, `responses/`, `schema/` are sub-packages imported by it — never the other way round (Go forbids the import cycle, which also enforces the layering).
- **Errors, not exceptions:** service and manager *return* domain errors (`return nil, exceptions.OrderNotFound{}`); `route.go` calls `c.Error(err)` and returns. The error-mapper middleware is the single place that does `errors.As(err, &domainErr)` → status + `{error: {code, message}}`, and logs unmapped errors as `error.unhandled` (log or throw, not both — `backend-logging.md` §1). Wrap with `fmt.Errorf("...: %w", err)` so `errors.As` still finds the type.
- **`context.Context` first:** every repository, service and manager method takes `ctx context.Context` as its first parameter and passes it down (`c.Request.Context()` from the route), so cancellation and the request-scoped logger flow through every layer.
- **Reads are detached by construction:** sqlc returns plain structs with no change tracking, so the "detach" rule is automatic. Writes are separate `UPDATE ... WHERE` queries in `query.sql`, never "load, mutate, save".
- **Unit of work:** `core/db.WithTx(ctx, db, func(q *sqlc.Queries) error { ... })` — the repository is constructed per transaction from `q.WithTx(tx)`; repositories never call `BeginTx` themselves.
- **Rows become domain structs in the repository:** `repository.go` maps each sqlc row struct to the `model.go` type: it parses enum strings with `ParseOrderStatus`, applies `.UTC()` to times, and converts nullable fields. sqlc row and params types never appear in `service.go` or `manager.go`. Type overrides go in `sqlc.yaml` (`backend-database.md` §3.1).
- **Interfaces belong to the consumer:** `service.go` declares the small repository interface it needs (Interface Segregation); `repository.go` provides the concrete type. Tests pass fakes from `tests/fakes/`.
- **No globals for dependencies:** `core/config`, `core/db` and `core/logging` are created once in `main.go` and passed down; package-level `var db *sql.DB` is a Flag.

## Layer responsibilities

* **route.ts** → HTTP layer only; maps endpoints to manager/service calls. Cross-cutting concerns (auth, logging, rate limiting, caching) are applied as **Decorator** middleware wrapping the handler — never inlined into the handler body.
* **model.ts** → Drizzle schema representing the DB table(s) (or stack-equivalent ORM model — see Stack-Specific Notes).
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
  - **Values come back as the domain type:** aware UTC datetimes, `Decimal`/decimal strings for money, enum members rather than raw strings, `UUID` rather than `str`. An unknown enum value or a naive timestamp read from the database is an error, not a pass-through. Tool-by-tool setup is in `backend-database.md` §3.1.
* **service.ts** → business logic; acts as a **Facade** over the repository, adapters, and strategies, so route/manager never talk to those directly. Delegates interchangeable logic (pricing, matching, scoring, notification channel, etc.) to injected **Strategy** classes instead of branching on type. After key state changes, emits domain events (**Observer**) for side effects — email, audit log, webhook — that don't belong inside the core transaction.
* **manager.ts** → guard checks. Guards are a **Chain of Responsibility**: an
  ordered list of guard handlers, each either passes the request on or
  rejects it. Adding a new guard means adding a handler, not editing a giant
  `if` block. This is the one thing `manager.ts` always does — even a
  resource with no lifecycle states still has guards (auth scope,
  idempotency key, input invariants).
* **state-machine.ts** (optional) → owns transitions when — and only when —
  the resource actually has more than one lifecycle state (e.g. an order
  going `pending → paid → shipped → delivered`, or a subscription cycling
  `trial → active → past_due → canceled`). This is the **State** pattern:
  each state's allowed transitions and behavior live in one place, so
  nothing becomes a switch statement covering every state combination.
  `manager.ts` calls into `state-machine.ts` to ask "is this transition
  legal from the current state?" as one guard in its chain — it doesn't
  reimplement the transition logic itself.
  **Trigger:** add `state-machine.ts` the moment a resource has more than
  one meaningful lifecycle state with transition rules between them. A
  resource that's just created/read/updated/deleted with no lifecycle
  (e.g. a `tags` or `preferences` feature) never needs this file —
  `manager.ts`'s guard chain alone is enough.
* **exceptions/** → one file per custom exception, all inheriting a common base exception so they're substitutable for it (Liskov). If which exception gets thrown depends on runtime conditions (e.g. mapping DB error codes to exception classes), that mapping is a **Factory Method**.
* **responses/** → one file per response DTO. When a response is assembled from several optional pieces, use a **Builder** instead of a constructor with a dozen optional args.
* **schema/** → one file per input validation schema (Zod / Valibot / Pydantic).
* **adapters/** → **Adapter**: wrap a third-party SDK or external API (payment gateway, email provider, etc.) behind the interface `service.ts` already expects, so swapping providers never touches business logic.
* **strategies/** → **Strategy**: an interchangeable algorithm, selected or injected at construction time instead of hardcoded.
* **factories/** → **Factory Method**: centralizes "which concrete class do I instantiate" decisions (which adapter, which strategy, which exception), so callers depend only on the returned interface, not the concrete type.
* **events/** → **Observer**: subscribers register against a subject; `service.ts` fires an event without needing to know who's listening.
* **commands/** → **Command**: wraps a write action as an object with `execute()` / `undo()`, so it can be queued, logged, retried, or reversed.
  Since `repository.ts` writes are bulk/statement updates by default (see
  above) and never hand back a tracked entity to diff against, `undo()`
  has nothing to reverse to unless something captured the "before" state
  first. A command that needs `undo()` must read (detached) and store the
  prior values itself, as an explicit step in `execute()`, before issuing
  the update — the repository will not do this for it. A command with no
  meaningful `undo()` (most of them) skips this and just calls the bulk
  update directly.
* **builders/** → **Builder**: step-by-step assembly of complex queries or DTOs, instead of one large call site.

### Patterns that live outside the feature folder

* **Singleton** → `app/core/db.ts` and `app/core/config.ts`. One connection pool and one config instance, globally accessible — this is app-wide, not per-feature, so it doesn't belong inside `app/api/<feature_name>/`.
* **Template Method** → `app/core/base-repository.ts` and `app/core/base-service.ts` fix the skeleton (e.g. validate → authorize → execute → respond); each feature's `repository.ts` / `service.ts` overrides just the feature-specific steps.
* **Facade** → doesn't need its own file; `service.ts` already plays this role over the repository/adapters/strategies, and `manager.ts` plays it over `service.ts` + guards.

## SOLID principles

* **S (Single Responsibility)** → each file/class has one reason to change; route handles HTTP, service handles logic, repository handles data, manager handles guards, state-machine handles lifecycle transitions. Patterns reinforce this by giving cross-cutting concerns their own file (adapters, strategies, decorators) instead of piling them into an existing layer.
* **O (Open/Closed)** → extend behavior via new classes or handlers, not by modifying existing ones. This is exactly what Strategy, Factory Method, Chain of Responsibility, and Decorator buy you: a new payment provider, guard, or middleware is a new file, not an edited one.
* **L (Liskov Substitution)** → subtypes (custom exceptions, adapters, strategies) must be substitutable for their base types without breaking behavior. Every exception in `exceptions/` extends a shared base exception; every adapter in `adapters/` implements the same interface the service expects.
* **I (Interface Segregation)** → keep interfaces/contracts small and focused; no class should be forced to implement methods it doesn't use. Adapters and strategies should expose only the methods `service.ts` actually calls.
* **D (Dependency Inversion)** → depend on abstractions, not concretions; inject repositories, adapters, and strategies rather than instantiating them directly inside a class. `service.ts` and `manager.ts` receive their dependencies via constructor/factory, never `new` them inline.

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
* `base-repository.ts`'s Template Method skeleton should accept an optional
  transaction/session handle rather than always opening its own connection.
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
8. **Rate Limit & Throttle** → `app/core/http/middleware/rate-limit.middleware.ts`, a **Decorator** in the shared middleware chain — applies per-client limits before a request ever reaches a feature's `route.ts`.
9. **Authenticate Properly** → `app/core/http/middleware/auth.middleware.ts` validates OAuth 2.0 tokens or signed API keys — never plaintext credentials — and attaches the resolved identity + scopes to the request for `manager.ts` to check.
10. **Cache with ETags** → `app/core/http/middleware/etag.middleware.ts` hashes the assembled response body (the `responses/` DTO, after detachment — never a tracked entity) and handles `If-None-Match` → `304`. If that hash is expensive to recompute per request, `repository.proxy.ts` (**Proxy**) is where you'd cache the *underlying detached data* so the repository read is cheap — but the hash itself is computed from the response shape, not from repository/entity state.
11. **Validate Every Request** → `schema/` — every route validates its input before `manager.ts` or `service.ts` ever runs, and rejects malformed input with a schema-shaped error via the same envelope from item 6. **Declare simple limits (length, range, format, array size) on the schema itself**, so they reach the OpenAPI spec and the form schemas generated from it (`testing.md` §4): Pydantic `Field(max_length=80)`, the Zod schema in `@hono/zod-openapi`, .NET Data Annotations (`[MaxLength(80)]`; minimal APIs enforce them only after `AddValidation()`, which answers with its own `400`, so map that to the item 6 envelope), or by hand in the Gin spec. A Pydantic `@field_validator` or a FluentValidation rule doesn't appear in the spec, so keep those for rules the schema can't express.
12. **Stay Backward-Compatible** → within a version (`v1`), `responses/` only ever gains new optional fields — never renames or removes one a client might depend on. A field removal or shape change is what forces item 2 (a new version), not an edit to `v1`.
13. **Front APIs with a Gateway** → `app/gateway.ts` — a **Facade** over the whole API that also implements the middleware order as a **Chain of Responsibility**: CORS → request context → auth → rate limit → idempotency → ETag → route. Every feature's `route.ts` mounts behind it; none of them reimplement these concerns.
14. **Use Webhooks for Events** → `events/<event_name>.subscriber.ts` (**Observer**) — instead of clients polling, a subscriber pushes the event payload to a registered webhook URL when `service.ts` emits it. Same folder, same pattern already used for internal side effects.
15. **Handle Long Jobs Async** → `commands/<command_name>.command.ts` (**Command**) wraps the long-running work; `route.ts` returns `{ jobId }` immediately as a resource (`/jobs/:id`, not `/checkStatus`); `app/core/http/jobs.ts` tracks status; clients poll `GET /jobs/:id`.
16. **Use a Response Envelope** → `app/core/http/envelope.ts` — every `responses/` file returns `{ data, meta, error }`; pagination info and errors each have one home instead of being bolted onto individual responses ad hoc.
17. **Apply Least Privilege** → tokens carry scopes attached by `auth.middleware.ts`; `manager.ts`'s guard chain (**Chain of Responsibility**) includes a scope-check guard, so each endpoint declares and enforces the minimum scope it needs, nothing broader.
18. **Explicit CORS Policy** → `app/core/http/middleware/cors.middleware.ts` allow-lists origins, methods, and headers explicitly; never wildcard origins when credentials/cookies are involved. **Expose `Retry-After` and `X-Request-ID`** (`expose_headers` / `exposeHeaders` / `WithExposedHeaders` / `ExposeHeaders`): neither is CORS-safelisted, so without it the browser hides the wait on a `429` and the id a user quotes when reporting an error. CORS goes outside any middleware that writes its own reply (Stack-specific notes → Middleware order).
19. **Sanitize Beyond Shape Validation** → `schema/` (item 11) validates *shape and type*; it does not by itself prevent injection or stored XSS. Free-text fields that get rendered elsewhere or interpolated into queries still need explicit escaping/sanitization at the point of output or query construction — call this out in `service.ts`, don't assume schema validation covers it.
20. **Never Log or Return Secrets** → `app/core/secrets.ts` is the only place secrets are loaded from; `error-mapper.ts` and any logging middleware must scrub known secret field names before writing to logs or returning error details to a client. Logging setup, request IDs, levels and what each layer logs, per stack, are in `backend-logging.md`.

> Items 9, 11, 17–20 are the security baseline of this list. The full OWASP mapping, with unsafe/safe code per stack and review flags, starts at `security-owasp.md`, which routes to `security-web-api.md` (Top 10:2025 + API Top 10) and the other security files. Load them for any endpoint that crosses a trust boundary.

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
  (file names per stack in Stack-specific notes; in .NET the top level is a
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
  * This catches every silent default in `backend-database.md` §3.1, so it's written with the table, not after the first bug.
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

## Guidance on applying patterns

Not every feature needs every pattern. (See the "don't force it" note and
trigger conditions at the top of this document.) As a rule of thumb:

* Every feature gets: `route.ts`, `model.ts`, `repository.ts`, `service.ts`, `manager.ts`, `exceptions/`, `responses/`, `schema/` (the original core).
* Add `adapters/` the moment the feature talks to an external API/SDK.
* Add `strategies/` the moment business logic branches on a "type" or "mode" in more than one place.
* Add `factories/` the moment you have more than one adapter/strategy/exception and need runtime selection logic.
* Add `events/` the moment a state change needs to trigger side effects that aren't part of the core transaction.
* Add `commands/` the moment a write action needs to be queued, retried, or undone.
* Add `builders/` the moment a query or DTO has more than ~4 optional pieces.
* Add `repository.proxy.ts` the moment a repository needs caching or an access-control check layered on top without touching the real implementation.
* Add `state-machine.ts` the moment the resource has more than one lifecycle state with transition rules — never bundle this into `manager.ts` itself.
* `Singleton` and `Template Method` are app-wide decisions made once in `app/core/`, not per-feature.
