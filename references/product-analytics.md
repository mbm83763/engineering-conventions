# Product Analytics

Instrument software so it shows **where users struggle and where business
processes stall, fail, loop or get abandoned**, not just page views. The rules
are provider-independent: they work with any analytics vendor or cloud. The
rest of this skill still governs folder layout, layering, database, logging
and security. §3 and §7 say where analytics fits into them.

Use this file when adding analytics or telemetry, tracking user events,
adding a tracked event, instrumenting a workflow to find bottlenecks, or
starting a project that mentions analytics. It isn't for analysing data that
has already been collected.

## Table of contents
1. [Workflow](#1-workflow)
2. [Event categories and contracts](#2-event-categories-and-contracts)
3. [Where the pieces live](#3-where-the-pieces-live)
4. [Naming and schema](#4-naming-and-schema)
5. [Tracking plan](#5-tracking-plan)
6. [Process analytics](#6-process-analytics)
7. [Logs, business events and analytics events](#7-logs-business-events-and-analytics-events)
8. [Privacy, keys and security](#8-privacy-keys-and-security)
9. [Definition of done](#9-definition-of-done)
- [Flags](#flags)

**Detail files: read only when needed**

| File | Read when |
|---|---|
| `analytics-providers.md` | No analytics provider is configured, or the current one is being questioned |
| `analytics-business-events.md` | Adding or changing backend business events, the outbox and its tables, delivery or deduplication |
| `analytics-process-mining.md` | The goal involves bottlenecks, cycle times, rework, SLAs, variants or any process metric |
| `analytics-cloud-options.md` | Choosing storage, messaging, warehouse, process-mining or reporting infrastructure |
| `templates/tracking-plan.md` (at the skill root) | `docs/tracking-plan.md` doesn't exist yet in the project |

---

## 1. Workflow

Follow these steps in order, every time.

**1. Inspect the repository and classify the project.** It's **Greenfield** (no analytics), an **Existing implementation** (SDKs, provider or tracking present), or **Partial** (some analytics, but key capabilities missing or inconsistent). Search for:
- **SDKs in manifests and lockfiles:** `posthog`, `mixpanel`, `amplitude`, `gtag`/`react-ga4`/GA4, `plausible`, `umami`, `@segment`/`analytics-node`, `rudder`, `applicationinsights`, `azure-monitor-opentelemetry`/`Azure.Monitor.OpenTelemetry`, `opentelemetry`, `heap`, `snowplow`, `hotjar`, `fullstory`, `logrocket`, `clarity`.
- **Calls:** `.track(`, `.identify(`, `.reset(`, `.capture(`, `trackEvent`, `TrackEvent`, `logEvent`, `page(`.
- **Config:** environment variable *names* that look like analytics keys or hosts (`*POSTHOG*`, `*MIXPANEL*`, `*SEGMENT*`, `*APPLICATIONINSIGHTS*`, `*ANALYTICS*`, `*GA_*`, `*TELEMETRY*`) in `.env.example`, settings classes, IaC and CI files. List key *names* only, never values (Environment Restrictions in `~/.claude/CLAUDE.md`).
- **Docs and governance:** `tracking-plan`, event schemas, consent or cookie banners, `opt_out`/`doNotTrack` handling.
- **Backend:** domain events, unit-of-work boundaries, `outbox`/`business_event`/`event_store` tables, existing queues or buses, warehouse or process-mining exports.

For an existing implementation, **extend what's there**. Don't add a competing provider or duplicate instrumentation unless you can name a concrete limitation, and say what it is.

**2. Establish the context.** Find out the target platforms, the business objective (product, process, marketing, or all), the business processes and their case identifiers, the current architecture (transaction boundaries, messaging), and the privacy and regulatory constraints. Ask only for what the repository can't tell you.

**3. Select a provider, only if none is configured.**
- Read `analytics-providers.md`, and **check current official docs and pricing** before comparing. Mark each point as verified (with a link) or assumed.
- Ask only the questions still open: platform, objective, whether session replay is needed, self-hosting or residency, budget and expected event volume.
- Give a short comparison and a recommendation, then **wait for the user's choice**. Until then, don't install dependencies, create accounts or write vendor-specific code.
- The provider-independent work can go ahead while you wait: the tracking plan, the business-event design, the `core/` contracts, and the outbox.

**4. Propose the smallest architecture that meets the need,** and explain the material tradeoffs. Keep three concerns separate:
- **A. Frontend interactions (best-effort):**
  - Page or screen views, important actions, form start, validation errors, abandonment signals, step navigation, and friction the backend can't see. Not every click or keystroke.
  - Before enabling autocapture, automatic page tracking or session replay, explain the value, the privacy impact, the volume and the noise.
  - Once a business case exists, put its `case_id` on related frontend events.
- **B. Backend business events (authoritative):**
  - Recorded when a domain transition is **confirmed by business logic and persistence**: successes, failures, retries and terminal outcomes. Never inferred from a click or an HTTP request.
  - Written in the **same transaction** as the business change, through the transactional outbox, wherever possible.
  - Reuse an existing bus or queue. Add a broker only for durable async delivery, buffering, or decoupled consumers. Details: `analytics-business-events.md`.
- **C. Analytical storage and process mining:**
  - The provider's store is not the system of record for business events.
  - Choose storage by volume, durability, retention, query needs and budget (`analytics-cloud-options.md`).
  - Never create cloud resources yourself (Environment Restrictions). Propose them with their cost, for the user to provision.

**5. Define events and update the tracking plan.** Create `docs/tracking-plan.md` from `templates/tracking-plan.md` if it's missing. Every event and every derived metric goes in the plan **before or with** the code that emits it (§5).

**6. Implement or extend the contracts and adapters** where §3 puts them. If an equivalent module exists, extend it.

**7. Instrument at the correct boundaries.** Frontend events go at the interaction. Business events go inside the service operation that commits the change, never in routes, managers, UI handlers or HTTP middleware.

**8. Add an outbox, broker or analytical store only when justified,** and state the reason in the summary.

**9. Write the tests** in `tests/<feature>/`, with recording fakes in `tests/fakes/` and never the real vendor. Cover, where applicable:
- a failing product-analytics adapter doesn't break the user's action
- the business event is persisted with the business change and **rolled back with it**
- a consumer that receives the same `event_id` twice applies it once
- `identify` runs after login and `reset` on logout
- non-production configuration gives a no-op adapter or a separate key
- no prohibited properties appear in emitted payloads

**10. Verify.**
- Run the tests (Verification Before Done in `SKILL.md`), and inspect real payloads for sensitive data.
- Confirm delivery in the provider's live view or debugger, or with a query against the event store. **Never claim events reached a provider without seeing them arrive.**
- If credentials, network access or an account is missing, say so and give the exact steps to verify.

**11. Summarize:** the files changed, the configuration needed (variable names only), the events added or changed, the tests run and their results, the verification status, and the outstanding work: assumptions, licensing, infrastructure cost, and unresolved privacy or residency questions.

## 2. Event categories and contracts

Four categories. Never mix them:

| Category | Source | Guarantee | Example |
|---|---|---|---|
| Frontend interaction event | Client | Best-effort | `checkout_started`, `form_validation_failed` |
| Backend business event | Server domain logic | Durable, deduplicated | `application_submitted`, `payment_completed` |
| Technical telemetry | Any | Per `backend-logging.md` | request latency, exceptions, traces |
| Derived metric | Computed from events | n/a, **never emitted** | cycle time, rework rate, conversion |

There are two contracts, because their reliability guarantees differ. Illustrative TypeScript:

```ts
type AnalyticsProperties = Record<string, string | number | boolean | null>;

// Best-effort, fire-and-forget. Failures are logged and swallowed.
interface ProductAnalytics {
  track(eventName: string, properties?: AnalyticsProperties): void;
  identify(userId: string): void;
  reset(): void;
}

// Durable: written in the business transaction (outbox), delivered asynchronously.
interface BusinessEvent {
  eventId: string;        // UUIDv7; consumers dedupe on this
  caseId?: string;        // wherever a case exists
  activityName: string;
  occurredAt: string;     // ISO 8601 UTC, server clock
  outcome?: string;
  actorType?: string;
  actorId?: string;       // pseudonymous
  reasonCode?: string;
  correlationId?: string; // the house request_id
  trafficClass: 'external' | 'internal' | 'test' | 'synthetic';  // required, so test traffic is never counted by default
  sequence?: number;      // per-case tiebreaker when timestamps collide
  sourceSystem?: string;  // when several systems emit
  schemaVersion: number;
  properties?: AnalyticsProperties;
}

interface BusinessEventRecorder {
  record(event: BusinessEvent, unitOfWork: UnitOfWork): Promise<void>;
}
```

- **Application code never calls a vendor SDK.** Vendor initialization, API calls, property renaming and SDK types stay inside adapters (`backend-architecture.md` → Adapter).
- **Product-analytics failures never break core operations.** Business-event recording **fails with the business transaction**, never separately from it.

## 3. Where the pieces live

Analytics is app-wide, so its contracts live in `core/`, never inside one
feature (`backend-architecture.md` → "Cross-feature shared code").

| Piece | Backend (FastAPI / Hono / ASP.NET Core) | Go (Gin) | Frontend | Android | Flutter | WPF |
|---|---|---|---|---|---|---|
| `ProductAnalytics` + no-op and vendor adapters | `app/core/analytics/` | `core/analytics` | `lib/analytics/`, exposed through a hook | `core/analytics` | `lib/core/analytics/`, exposed as a provider | `Core/Analytics/`, registered in the Generic Host |
| `BusinessEventRecorder` | `app/core/events/` | `core/events`; each consuming `service.go` declares the small interface it needs | — | — | — | `Core/Data/` — only in an app that writes to a shared database directly (`desktop-wpf-security-release.md` §5) |
| Recording a business event | In the feature's `service.*`, in the same unit of work (`app/core/unit-of-work.*`, EF `SaveChanges`, the SQLAlchemy session) | In the `core/db.WithTx` callback, with the same `*sqlc.Queries` | — | — | — | Direct-DB apps: in the repository, in the same `SaveChanges` as the write |
| Outbox relay | The project's job runner: a timer trigger on Azure Functions (`backend-function-apps.md`), a `BackgroundService` in ASP.NET Core, a worker process for FastAPI or Hono | A worker goroutine started in `main.go` with the app's context | — | — | — | Never in the desktop app: a server-side job reads the outbox |
| Tracking plan | `docs/tracking-plan.md` at the repo root (a monorepo has one plan) | same | same | same | same | same |

- **Frontend events** go in containers or hooks, never in presentational components (`frontend-data-layer.md` §2). The `lib/analytics` adapter swallows and logs its own failures.
- **Android** calls `core/analytics` from ViewModels, never from composables. Business outcomes come from the API, not the app.
- **Flutter** calls the analytics provider from controllers, never from widgets. Business outcomes come from the API, not the app.
- **WPF** calls `Core/Analytics` from ViewModels, never from Views or code-behind. An app that talks to an API gets business outcomes from the API, like mobile; an app that writes to a shared database directly records them itself, in the write's own `SaveChanges`.
- **Smart contracts** emit events, not analytics. The backend indexer turns finalized contract events into business events through the outbox (`contracts-dapp.md` §8); the dApp's frontend events follow the frontend rules, and **never carry wallet addresses** to an analytics vendor (`contracts-dapp.md` §10).
- **Firmware** emits no analytics. Device health belongs to device management (`firmware-esp-idf.md` §11, I8).
- **The business-event tables** are in house database style in `analytics-business-events.md` §4.

## 4. Naming and schema

- **Event names:** `snake_case`, `object_action`, past-tense verb: `signup_completed`, `document_uploaded`, `application_submitted`.
- **Emit only things that happened.** Rework shows up as repeated `document_review_completed` events on one `case_id`. There is never a `document_review_repeated` event.
- **One vocabulary per process:** each business event's `activity_name` is either **identical** to the event name, or mapped in the tracking plan's mapping table.
- **Business event fields:** `event_id`, `case_id`, `activity_name`, `occurred_at`, `recorded_at`, `outcome`, `actor_type`, `reason_code`, `correlation_id`, `schema_version`. Meanings, rules, and how they map to house column names are in `analytics-business-events.md` §2 and §4.
- **Timestamps** are UTC and server-generated, **never taken from the client clock**.
- **Tag internal, QA and automated traffic** with a `traffic_class` of `external | internal | test | synthetic`. Suppress it from third-party product analytics; keep it, flagged, in the business-event store.

## 5. Tracking plan

`docs/tracking-plan.md` documents, per event:
- the name, and the `activity_name` mapping for business events
- its purpose and the business question it answers
- its source, and the exact trigger condition
- whether it's an attempt, a success, a failure or a completion
- required and optional properties, with types
- the process or funnel it belongs to
- its privacy classification and prohibited data
- its delivery guarantee and deduplication

- **Derived metrics** get their own section, with an exact formula, the source events, and how incomplete cases are treated.
- **When one user action produces both a frontend and a backend event,** document why both exist and how they're linked.
- **The plan is part of the change, not an extra document** (Scope in `SKILL.md`). Update it in the same commit whenever an event's name, properties, trigger or meaning changes. The patch note names added or changed events under "What changed" (`git-and-release.md` §4).

## 6. Process analytics

When the goal is to find pain points, instrument the **process** before the
pages. Identify the process and its `case_id`, then capture each meaningful
activity transition with a server timestamp, including failures, returns and
terminal outcomes. The event log needs at least `case_id`, `activity_name`
and a timestamp, in preserved order. Metric definitions and evidence standards
are in `analytics-process-mining.md`.

**Never call something a bottleneck** just because it has many errors or long
durations. State the metric, its definition, the time window, the number of
cases affected and the baseline, and keep measured facts apart from
hypotheses.

## 7. Logs, business events and analytics events

The house uses "event" for three different things. Keep them apart:

| | Log event | Business event | Product-analytics event |
|---|---|---|---|
| Rules | `backend-logging.md` | this file + `analytics-business-events.md` | this file |
| Name | dotted: `order.payment.captured` | `object_action`, past tense: `payment_completed` | `object_action`: `checkout_started` |
| Store | log pipeline (rotated, may be sampled) | `business_event` table: durable, deduplicated | vendor: best-effort |
| Used for | operations and debugging | process truth, process metrics | product behaviour, funnels |

- **The service does both.** It records the business event inside the unit of work. After commit, it logs the state change as `backend-logging.md` §4 requires, with `event_id` in the log fields. The log line never carries the event payload.
- **`correlation_id` is the house `request_id`** from the request-context middleware. When tracing is on, `trace_id` links the event to the trace.
- **Logs and telemetry are never the business-event store.** That includes Application Insights with adaptive sampling.

## 8. Privacy, keys and security

- **Never collect** passwords, auth tokens, payment credentials, or sensitive personal or financial data the business question doesn't need.
- **Pseudonymous IDs:** `identify` with the pseudonymous public user ID (`backend-database.md` §2), never an email or an internal sequence. Call `reset` on logout, alongside the session clean-up in `security-passwords-sessions.md` §2. Keep sensitive values out of event names, properties, URLs, exception messages and logs.
- **Keys and hosts** come from the single settings loader (`tooling-and-config.md`, `security-errors-logging.md` §8), with only their names in `.env.example`. A frontend key in `VITE_*` is acceptable only if the vendor documents it as a public, ingest-only key. Admin and personal API keys stay server-side (`security-react.md` §9).
- **Non-production environments** get the no-op adapter or a separate project key, selected by the environment setting. Non-production traffic never reaches production analytics.
- **Third parties get an allow-listed subset** of properties per event type, never whole business-event payloads. Treat the vendor as a third party in the threat model when analytics is first added (`security-threat-model-and-tests.md` §1).
- **Session replay** needs masking rules and consent before it's switched on. It's never a default. Respect consent and opt-out for the jurisdiction.
- **Minimize what's collected,** and set retention and access controls per store.
- **In regulated or enterprise settings,** raise unresolved security, residency or data-protection questions **before** collection is enabled.

## 9. Definition of done

- [ ] Existing analytics reused or extended. Any new provider justified.
- [ ] Vendor SDKs isolated behind adapters in `core/analytics` / `lib/analytics`.
- [ ] Separate product-analytics and business-event contracts, each with its own guarantee.
- [ ] Event names and properties match the tracking plan, updated in the same change.
- [ ] Business outcomes recorded at authoritative domain boundaries, with server UTC timestamps.
- [ ] Durability and deduplication defined for business events.
- [ ] Non-production and internal traffic excluded or flagged.
- [ ] Privacy safeguards in place: allow-lists, masking, consent.
- [ ] Tests cover the new instrumentation and its failure paths, and they pass.
- [ ] Setup, configuration and verification documented.
- [ ] Assumptions, licensing and infrastructure costs documented.

**For every new event:**
- [ ] It's necessary, clearly named, and not a derived metric.
- [ ] It's emitted from the correct source, at the correct point in the workflow.
- [ ] Its properties are typed, useful, and free of sensitive data.
- [ ] It includes `case_id` where a business case exists.
- [ ] It has an updated tracking-plan entry.
- [ ] Duplication, failure handling and delivery guarantees are addressed.
- [ ] Its tests pass.
- [ ] It's verifiable in the intended destination.

## Flags

- A vendor SDK imported outside `core/analytics` / `lib/analytics`
- A business event recorded in a route, manager, middleware, composable or UI component, or after commit in a separate call
- Success inferred from an HTTP status or a frontend event; client-supplied timestamps
- A log line carrying a business-event payload, or logs or sampled telemetry used as the business-event store
- An analytics admin key in `VITE_*`, or production analytics reachable from a non-production environment
- Autocapture or session replay switched on with no stated value, masking or consent
- An event added with no tracking-plan entry in the same change
- A bottleneck claimed without a metric, a window, `n` and a baseline
