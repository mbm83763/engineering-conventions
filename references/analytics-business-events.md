# Analytics: Backend Business Events

Part of the analytics rules. Entry point and workflow: `product-analytics.md`.

Read this when adding or changing backend business events, the outbox,
delivery or deduplication. Business events are the **authoritative** record
of process transitions. Product-analytics events never replace them.

## Contents

1. What qualifies as a business event
2. Schema
3. Where to record
4. Transactional outbox
5. Delivery (relay)
6. Deduplication and ordering
7. Forwarding to product analytics
8. Schema evolution
9. Retention and access
10. Tests
11. Flags

---

## 1. What qualifies as a business event

A business event records a **domain state transition that business logic
confirmed and persistence committed**:

- Successes: `application_submitted`, `document_review_completed`, `application_approved`, `payment_completed`
- Negative and terminal outcomes: `application_rejected`, `workflow_step_failed`, `request_returned_for_correction`, `case_cancelled`
- Retries: emit the activity again with an `attempt` property, or a `*_failed` event per failed attempt. Never collapse attempts into one event.

Not business events: an HTTP request arriving, a button click, a validation
error shown in the UI (frontend event), an exception (technical telemetry), or
a computed number (derived metric).

## 2. Schema

| Field | Type | Required | Rules |
|---|---|---|---|
| `event_id` | UUID (v7 preferred for sortability) or ULID | Yes | Generated once by the producer. Consumers dedupe on it |
| `case_id` | string | Yes, where a case exists | Pseudonymous business instance ID (public ID, not an internal sequence that leaks volume, and never an email) |
| `activity_name` | string | Yes | Identical to the event name, or mapped in the tracking plan |
| `occurred_at` | timestamp, UTC, ms precision | Yes | When the activity happened, from the **server** clock or the authoritative source system's clock |
| `recorded_at` | timestamp, UTC | Yes | When the event row was persisted (database default) |
| `outcome` | enum | When it has one | From a defined list, e.g. `succeeded`, `failed`, `rejected`, `returned` |
| `actor_type` | enum | Recommended | e.g. `customer`, `employee`, `system`, `partner`. Approved categories only |
| `actor_id` | string | Optional | Pseudonymous. Omit if the actor's identity isn't needed for the question |
| `reason_code` | enum | On failure, rejection or rework | Coded, never free text that may contain personal data |
| `correlation_id` | string | Recommended | Links to the request or trace in technical telemetry |
| `schema_version` | integer | Yes | Per event type. Bumped on breaking change |
| `sequence` | integer | Optional | Per-case monotonic tiebreaker when timestamps collide |
| `source_system` | string | When several systems emit | Origin of the event |
| `traffic_class` | enum | Yes | `external`, `internal`, `test`, `synthetic`. Flag, don't drop |
| `properties` | JSON object | Optional | Typed, allow-listed, documented in the tracking plan |

Rules:
- Timestamps never come from the client. If the activity happened in an external system (payment provider, partner), use that system's timestamp from its confirmed callback, and record your own `recorded_at`.
- Enums are defined in the tracking plan. An unknown value is a bug, not a new category.
- No personal data in `activity_name`, `reason_code` or property names.

## 3. Where to record

Inside the **service or domain operation** that performs the change, in the
same unit of work, after business rules pass and **before commit**:

```
begin transaction
  load case, apply domain rule
  persist state change
  recorder.record(event, tx)      # same transaction
commit                            # both or neither
```

- In the house layout that's the feature's `service.*`, through the `BusinessEventRecorder` in `core/events` (`product-analytics.md` §3), never `route.*`, `manager.*`, middleware or UI code.
- Not after the commit as a separate call. A crash between the two loses the event.
- A failure path that rolls back the business change gets its failure event (e.g. `workflow_step_failed`) written **in a new, separate transaction** after the rollback, because the original transaction is gone. Document this in the tracking plan.
- If the change happens in an external system, record the event when your system receives a **confirmed** result (webhook or poll), using an `event_id` derived deterministically from the external ID so redelivery is idempotent.

## 4. Transactional outbox

Use it when the event must leave the database (provider, broker, warehouse).
If the event table *is* the analytical source and nothing consumes it
asynchronously, the event table alone is enough. Don't add a relay without a
consumer.

In the house this is **two tables** following `backend-database.md`:
- an **append-only history** (`business_event`): the app identity gets `INSERT, SELECT` only (§6 there); corrections are new events, never updates;
- a **mutable outbox** (`business_event_outbox`): the relay identity gets `SELECT, UPDATE` on it, and `SELECT` on `business_event`, where the payload is.

Prefix both with the app name when the database is shared. SQL Server:

```sql
CREATE TABLE business_event (
    business_event_id  BIGINT IDENTITY   NOT NULL,
    event_id           UNIQUEIDENTIFIER  NOT NULL,
    case_id            NVARCHAR(64)      NULL,
    activity_name      NVARCHAR(100)     NOT NULL,
    outcome            NVARCHAR(32)      NULL,
    actor_type         NVARCHAR(32)      NULL,
    actor_id           NVARCHAR(64)      NULL,
    reason_code        NVARCHAR(64)      NULL,
    sequence_number    INT               NULL,
    source_system      NVARCHAR(64)      NULL,
    traffic_class      NVARCHAR(16)      NOT NULL,  -- no default: a forgotten value must fail, not count as external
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
    next_attempt_at_utc       DATETIME2(3)      NOT NULL CONSTRAINT DF_business_event_outbox_next_attempt_at_utc DEFAULT SYSUTCDATETIME(),
    dead_lettered_at_utc      DATETIME2(3)      NULL,
    last_error_code           NVARCHAR(64)      NULL,
    CONSTRAINT PK_business_event_outbox PRIMARY KEY (business_event_outbox_id),
    CONSTRAINT UQ_business_event_outbox_event_id UNIQUE (event_id),
    CONSTRAINT FK_business_event_outbox_business_event FOREIGN KEY (event_id) REFERENCES business_event (event_id)
);
CREATE INDEX IX_business_event_outbox_next_attempt_at_utc ON business_event_outbox (next_attempt_at_utc, business_event_outbox_id)
    WHERE published_at_utc IS NULL AND dead_lettered_at_utc IS NULL;
```

- **PostgreSQL:** use the `timestamptz`, `uuid` and `jsonb` types from `backend-database.md` §3, and the same partial index for the relay. **SQLite:** `STRICT` tables with the CHECKs from `backend-database.md` §3.
- **Add `CHECK`s for `outcome`, `actor_type` and `reason_code`** using the values from the tracking plan.
- **Column names follow the house; event fields follow §2.** The repository maps between them:

  | Event field | Column |
  |---|---|
  | `occurred_at` | `occurred_at_utc` |
  | `recorded_at` | `created_at_utc` |
  | `sequence` | `sequence_number` |
  | `published_at` | `published_at_utc` |
  | `attempts` | `attempt_count` |
  | `last_error` | `last_error_code` |

- **`event_id` is a UUIDv7** generated by the app (`backend-database.md` §2), stable across retries.
- **The tables are created by the project's migration tool**, against a local database only (Environment Restrictions in `~/.claude/CLAUDE.md`).
- **Purging published outbox rows always filters**, e.g. `WHERE published_at_utc < @cutoff`. Never an unfiltered `DELETE`. The purge runs as an identity granted `DELETE` on the outbox only.

## 5. Delivery (relay)

The relay reads unpublished rows, publishes them, then marks them published.
Delivery is **at-least-once**.

- **Polling:** claim a batch without blocking other workers. PostgreSQL: `SELECT ... WHERE published_at_utc IS NULL AND dead_lettered_at_utc IS NULL AND next_attempt_at_utc <= now() ORDER BY next_attempt_at_utc, business_event_outbox_id LIMIT n FOR UPDATE SKIP LOCKED`. SQL Server: `WITH (UPDLOCK, READPAST, ROWLOCK)` on `business_event_outbox`. Others: an equivalent lease column.
- **Change data capture:** Debezium or the database's CDC/change feed, when it already exists or volume demands it.
- Retry with exponential backoff and jitter: a failure raises `attempt_count` and sets `next_attempt_at_utc`, so a broken event waits without blocking the ones behind it. After N attempts, set `dead_lettered_at_utc` with a coded error, and alert. Never drop it silently; to retry one, clear the column.
- The relay's own failures are technical telemetry: log them with `event_id`, never with the payload.
- Reuse an existing job runner, queue or bus. Add a broker (`analytics-cloud-options.md`) only for fan-out to several consumers, buffering bursts, or decoupled teams.

## 6. Deduplication and ordering

- Every consumer is idempotent on `event_id`: a unique constraint on the destination, an upsert, or a processed-IDs table written in the consumer's own transaction.
- Use stable `event_id`s everywhere. Never regenerate them on retry.
- Order per case by `occurred_at`, then `sequence`. Don't rely on arrival order. Brokers that guarantee per-key order (partition or session key = `case_id`) help but don't replace the timestamps.
- Late events are normal. Analytical queries window by `occurred_at`, not `recorded_at`.

## 7. Forwarding to product analytics

Optional: forward business events server-side to the product-analytics
provider so funnels can include confirmed outcomes.

- Forward an **allow-listed subset** of properties per event type, never the full payload.
- Send with the same pseudonymous user ID used by `identify`, and with `case_id`.
- Pass `event_id` as the provider's insert or dedup ID when the provider supports it.
- Skip events whose `traffic_class` isn't `external`, unless the plan says otherwise.
- Forwarding failures retry through the relay. They never touch the business transaction.

## 8. Schema evolution

- Adding an optional property is non-breaking: same `schema_version`.
- Renaming or removing a property, changing a type, or changing the meaning of a trigger is breaking: bump `schema_version`, update the tracking plan, and keep consumers able to read both versions for the retention window.
- Renaming an event or activity: emit the new name from a defined date, record the mapping in the tracking plan, and never rewrite history.

## 9. Retention and access

- Set retention per store: event history (by business or legal need), outbox (short, after publishing), raw archive (cheap storage, if any).
- Restrict read access to the event history. It reveals business volumes and behavior.
- Support data-subject deletion: pseudonymous IDs let you delete the mapping rather than rewrite the event log, where the law allows. Confirm with the data protection owner.

## 10. Tests

- Business change + event commit together. A forced failure after `record` rolls back **both**.
- The failure path writes its failure event after rollback.
- The relay marks rows published only after a successful publish, and retries on failure.
- A consumer given the same `event_id` twice produces one effect.
- `occurred_at` comes from the server or a fake clock, never from request input.
- The payload contains only allow-listed properties.

## 11. Flags

- An event recorded in a controller or after commit in a separate call
- Success inferred from an HTTP status or a frontend event
- Client-supplied timestamps
- No `event_id`, or `event_id` regenerated on retry
- A consumer without deduplication
- Free-text `reason_code`, or personal data in properties
- Sampled telemetry used as the business event store
- A broker added with a single consumer and no buffering need
- Event columns that break `backend-database.md` naming (no `_utc` suffix, unnamed constraints, `TIMESTAMP` without a time zone)
- An append-only `business_event` table the app identity can `UPDATE` or `DELETE`; an unfiltered purge of the outbox
