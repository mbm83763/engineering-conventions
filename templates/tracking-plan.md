# Tracking Plan

> Source of truth for every tracked event and derived metric in this project.
> Update it in the same change that adds or alters an event, property, trigger or meaning.

| | |
|---|---|
| Product / service | <name> |
| Product analytics provider | <provider, or "none: business events only"> |
| Business event store | <e.g. `business_event` table in <database>> |
| Owners | <team / people> |
| Last updated | <YYYY-MM-DD> |

## 1. Conventions

- **Names:** `snake_case`, `object_action`, past tense (`application_submitted`).
- **Categories:** `frontend` (best-effort interaction) · `business` (backend-confirmed, durable) · `technical` (telemetry, not listed here) · `derived` (computed, never emitted).
- **Timestamps:** business events use server UTC `occurred_at`. The client clock is never used.
- **Identity:** pseudonymous user ID from `<source>`. `identify` after login, `reset` on logout.
- **Traffic classification:** `traffic_class` = `external | internal | test | synthetic`. Internal and test traffic is suppressed from the provider and flagged in the event store.
- **Environments:** <which environments send data, and to which project or key>.
- **activity_name:** <identical to the event name | see the mapping table in §4>.

## 2. Processes and funnels

### <Process name>

| | |
|---|---|
| Case | <what one case is> |
| `case_id` | <source and format, pseudonymous> |
| Start activity | <event> |
| Terminal activities | <events> |
| Happy path | <a → b → c> |
| SLA | <from → to, target, calendar or business time> |
| Stalled / abandoned thresholds | <durations, and who owes the next step> |
| Segmentation dimensions | <channel, product type, …> |

### <Funnel name>

| Step | Event | Window |
|---|---|---|
| 1 | <event> | — |
| 2 | <event> | <within N days of step 1> |

## 3. Event catalogue

| Event | Category | Source | Kind | Process / funnel | Delivery | Status |
|---|---|---|---|---|---|---|
| `<event_name>` | business | backend | success | <process> | durable, dedup on `event_id` | live / planned / deprecated |

*Kind = attempt · success · failure · completion.*

### `<event_name>`

| | |
|---|---|
| Purpose | <why it exists> |
| Business question | <what it answers> |
| Category / source | <business / backend `<module or service>`> |
| Trigger | <exact condition, e.g. "after the application row is committed with status SUBMITTED"> |
| Kind | <attempt / success / failure / completion> |
| `activity_name` | <value> |
| Process / funnel | <name, step> |
| Delivery | <best-effort / durable via outbox> · dedup: <on `event_id` / provider insert ID> |
| Destinations | <event store, provider (allow-listed fields), …> |
| Privacy | <classification> · prohibited: <fields that must never appear> |
| Schema version | <n> |
| Related events | <frontend/backend pair and why both exist> |

| Property | Type | Required | Allowed values / format | Sent to provider |
|---|---|---|---|---|
| `case_id` | string | yes | public case ID | yes |
| `<prop>` | <type> | <yes/no> | <enum or format> | <yes/no> |

## 4. Activity mapping

*Only needed if `activity_name` differs from the event name.*

| Event name | `activity_name` | Since |
|---|---|---|

## 5. Frontend ↔ backend pairs

| User action | Frontend event | Business event | Why both | Link |
|---|---|---|---|---|
| <Submit application> | `application_submit_clicked` | `application_submitted` | Click shows intent and friction; the business event confirms success | `case_id`, `correlation_id` |

## 6. Derived metrics

| Metric | Formula | Source events | Window / cohort | Incomplete cases | Segments |
|---|---|---|---|---|---|
| <Cycle time> | <terminal.occurred_at − start.occurred_at, completed cases> | <events> | <by case start date> | <reported separately as open-case age> | <dimensions> |

## 7. Privacy

- Never collected: passwords, auth tokens, payment credentials, <project-specific>.
- Consent: <mechanism, and which events need consent>.
- Session replay: <off | on, with masking rules>.
- Retention: provider <period>, event store <period>, archive <period>.
- Access: <who can read which store>.

## 8. Change log

| Date | Change | Events affected | Schema version |
|---|---|---|---|
| <YYYY-MM-DD> | Initial plan | — | — |
