# Product Analytics in the House Stack

The **product-analytics** skill (`~/.claude/skills/product-analytics/`) is
provider- and stack-neutral. It decides *what* to track and *how reliably*:
the tracking plan, frontend events versus backend business events, the
outbox, and process metrics. This file says *where* those pieces go in the
house layout and how they meet the house rules. Load it together with that
skill. Where the two disagree on layout, naming, database, logging or
security, the house rules win, as that skill itself says.

If the product-analytics skill isn't installed, say so, and don't improvise
an analytics design from this file alone.

## Table of contents
1. [Where the pieces live](#1-where-the-pieces-live)
2. [Business event tables](#2-business-event-tables)
3. [Logs, business events and analytics events](#3-logs-business-events-and-analytics-events)
4. [Keys, privacy and security](#4-keys-privacy-and-security)
5. [Tests and docs](#5-tests-and-docs)
- [Flags](#flags)

---

## 1. Where the pieces live

Analytics is app-wide, so its contracts live in `core/`, never inside one
feature (`backend-architecture.md` → "Cross-feature shared code").

| Piece | Backend (FastAPI / Hono / ASP.NET Core) | Go (Gin) | Frontend | Android |
|---|---|---|---|---|
| `ProductAnalytics` (`track`/`identify`/`reset`) + no-op and vendor adapters | `app/core/analytics/` | `core/analytics` | `lib/analytics/`, exposed through a hook | `core/analytics` |
| `BusinessEventRecorder` | `app/core/events/` | `core/events`; each consuming `service.go` declares the small interface it needs | — | — |
| Recording a business event | Inside the feature's `service.*`, in the same unit of work (`app/core/unit-of-work.*`, EF `SaveChanges`, SQLAlchemy session) | Inside the `core/db.WithTx` callback, using the same `*sqlc.Queries` | — | — |
| Outbox relay | The project's job runner: a timer trigger on Azure Functions (`backend-function-apps.md`), a `BackgroundService` in ASP.NET Core, a worker process for FastAPI or Hono | A worker goroutine started in `main.go` with the app's context | — | — |
| Tracking plan | `docs/tracking-plan.md` at the repo root (monorepo: one plan for the repo) | same | same | same |

- **Never record business events in `route.*`, `manager.*`, middleware, or UI code.** That's the house layering and the product-analytics skill's rule.
- **Frontend events at the interaction:** in containers or hooks, never in presentational components (`frontend-data-layer.md` §2). The `lib/analytics` adapter swallows and logs its own failures.
- **Android** calls `core/analytics` from ViewModels, never from composables. Business outcomes come from the API, not the app.
- **Firmware** emits no analytics. Device health stays in device management (`firmware-esp-idf.md` §11, I8).

## 2. Business event tables

The product-analytics skill's sample outbox table is generic. In the house it
becomes two tables that follow `backend-database.md`:
- an **append-only history** (`business_event`): the app identity gets `INSERT, SELECT` only (§6 there);
- a **mutable outbox** (`business_event_outbox`): the relay identity gets `SELECT, UPDATE` on it.

Prefix both with the app name when the database is shared. SQL Server:

```sql
CREATE TABLE business_event (
    business_event_id  BIGINT IDENTITY   NOT NULL,
    event_id           UNIQUEIDENTIFIER  NOT NULL,
    case_id            NVARCHAR(64)      NULL,
    activity_name      NVARCHAR(100)     NOT NULL,
    outcome            NVARCHAR(32)      NULL,
    actor_type         NVARCHAR(32)      NULL,
    reason_code        NVARCHAR(64)      NULL,
    traffic_class      NVARCHAR(16)      NOT NULL CONSTRAINT DF_business_event_traffic_class DEFAULT N'external',
    correlation_id     NVARCHAR(64)      NULL,
    schema_version     INT               NOT NULL,
    occurred_at_utc    DATETIME2(3)      NOT NULL,
    created_at_utc     DATETIME2(3)      NOT NULL CONSTRAINT DF_business_event_created_at_utc DEFAULT SYSUTCDATETIME(),
    payload            NVARCHAR(MAX)     NOT NULL,
    CONSTRAINT PK_business_event PRIMARY KEY (business_event_id),
    CONSTRAINT UQ_business_event_event_id UNIQUE (event_id),
    CONSTRAINT CK_business_event_traffic_class CHECK (traffic_class IN (N'external', N'internal', N'test', N'synthetic')),
    CONSTRAINT CK_business_event_payload CHECK (ISJSON(payload) = 1)
);
CREATE INDEX IX_business_event_case_id_occurred_at_utc ON business_event (case_id, occurred_at_utc);

CREATE TABLE business_event_outbox (
    business_event_outbox_id  BIGINT IDENTITY   NOT NULL,
    event_id                  UNIQUEIDENTIFIER  NOT NULL,
    created_at_utc            DATETIME2(3)      NOT NULL CONSTRAINT DF_business_event_outbox_created_at_utc DEFAULT SYSUTCDATETIME(),
    published_at_utc          DATETIME2(3)      NULL,
    attempt_count             INT               NOT NULL CONSTRAINT DF_business_event_outbox_attempt_count DEFAULT 0,
    last_error_code           NVARCHAR(64)      NULL,
    CONSTRAINT PK_business_event_outbox PRIMARY KEY (business_event_outbox_id),
    CONSTRAINT UQ_business_event_outbox_event_id UNIQUE (event_id),
    CONSTRAINT FK_business_event_outbox_business_event FOREIGN KEY (event_id) REFERENCES business_event (event_id)
);
CREATE INDEX IX_business_event_outbox_published_at_utc_created_at_utc ON business_event_outbox (published_at_utc, created_at_utc);
```

- **PostgreSQL:** use the `timestamptz`, `uuid` and `jsonb` types from `backend-database.md` §3, and a partial index `WHERE published_at_utc IS NULL` for the relay. **SQLite:** `STRICT` tables with the CHECKs from §3 there.
- **Add `CHECK`s for `outcome`, `actor_type` and `reason_code`** with the values from the tracking plan. An unknown value is a bug, not a new category.
- **Column names follow the house, payload fields follow the skill**, and the repository maps between them:

  | Event field | Column |
  |---|---|
  | `occurred_at` | `occurred_at_utc` |
  | `recorded_at` | `created_at_utc` |
  | `published_at` | `published_at_utc` |
  | `attempts` | `attempt_count` |
  | `last_error` | `last_error_code` |

- **`event_id` is a UUIDv7** generated by the app (`backend-database.md` §2), stable across retries.
- **The tables are created by the project's migration tool**, against a local database only (Environment Restrictions).
- **Purging published outbox rows always filters**, e.g. `WHERE published_at_utc < @cutoff`. Never an unfiltered `DELETE`. The purge runs as an identity granted `DELETE` on the outbox only.

## 3. Logs, business events and analytics events

The house uses "event" for three different things. Keep them apart:

| | Log event | Business event | Product-analytics event |
|---|---|---|---|
| Rules | `backend-logging.md` | product-analytics skill + §2 above | product-analytics skill |
| Name | dotted: `order.payment.captured` | `object_action`, past tense: `payment_completed` | `object_action`: `checkout_started` |
| Store | log pipeline (rotated, may be sampled) | `business_event` table: durable, deduplicated | vendor: best-effort |
| Used for | operations and debugging | process truth, process metrics | product behaviour, funnels |

- **The service does both.** It records the business event inside the unit of work. After commit, it logs the state change as `backend-logging.md` §4 already requires, with `event_id` in the log fields. The log line never carries the event payload.
- **`correlation_id` is the house `request_id`** from the request-context middleware. When tracing is on, `trace_id` links the event to the trace.
- **Logs and telemetry are never the business-event store.** Application Insights with adaptive sampling is a Flag in both skills.

## 4. Keys, privacy and security

- **Keys and hosts** come from the single settings loader (`tooling-and-config.md`, `security-topics.md` §8), with only their names in `.env.example`.
- **A frontend key in `VITE_*` is acceptable only if the vendor documents it as a public, ingest-only key** (a "project API key" that can only send events). Admin and personal API keys stay server-side (`security-topics.md` §9).
- **Non-production environments get the no-op adapter** or a separate project key, selected by the environment setting. A feature flag can't turn production analytics on in development.
- **Identity:** `identify` with the pseudonymous public user ID, never an email or an internal sequence (`backend-database.md` §2). Call `reset` on logout, alongside the session clean-up in `security-topics.md` §2.
- **Allow-list what leaves the system:** the properties forwarded to a vendor are allow-listed per event type. Treat the vendor as a third party under A01/A02, and record the data flow in the threat model when analytics is first added (`security-threat-model-and-tests.md` §1).
- **Session replay** needs masking rules and consent before it's switched on. Raise it in the threat model; it's not a default.

## 5. Tests and docs

- **Tests** go in `tests/<feature>/`. Recording fakes for `ProductAnalytics` and `BusinessEventRecorder` live in `tests/fakes/` (`backend-architecture.md` → "Testing structure"). The skill's test list applies unchanged: rollback together, dedupe on `event_id`, a failing adapter doesn't break the action, and no prohibited properties.
- **The tracking plan is part of the change, not an extra document** (Scope in `SKILL.md`). Update it in the same commit as the event.
- **The patch note** names added or changed events under "What changed" (`git-and-release.md` §4).

## Flags

- A vendor SDK imported outside `core/analytics` / `lib/analytics`
- A business event recorded in a route, manager, middleware, composable or UI component, or after commit in a separate call
- Business-event columns that break `backend-database.md` naming: no `_utc` suffix, unnamed constraints, `TIMESTAMP` without a time zone
- An append-only `business_event` table the app identity can `UPDATE` or `DELETE`
- A log line carrying a business-event payload, or logs or sampled telemetry used as the business-event store
- An analytics admin key in `VITE_*`, or production analytics reachable from a non-production environment
- An event added with no tracking-plan entry in the same change
