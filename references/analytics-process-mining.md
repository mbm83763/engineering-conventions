# Analytics: Process Mining and Process Metrics

Part of the analytics rules. Entry point and workflow: `product-analytics.md`.

Read this when the goal involves bottlenecks, cycle times, rework, SLAs,
variants, abandonment, or any process-level metric. Every metric below is
**derived**: computed from events, never emitted as an event.

## Contents

1. Event log requirements
2. Case boundaries
3. Metric definitions
4. Incomplete cases
5. Segmentation
6. Data quality and exclusions
7. Evidence standards
8. Tools and export

---

## 1. Event log requirements

**Minimum:** `case_id`, `activity_name`, `timestamp` (= `occurred_at`, UTC).

**Recommended:**

| Column | Why |
|---|---|
| `event_id` | Dedup and traceability back to the source event |
| `lifecycle` (`start` / `complete`) or paired `*_started` / `*_completed` events | Separates **execution time** from **waiting time**. Without it, only time *between* activities is measurable |
| `sequence` | Stable order when timestamps tie |
| `outcome`, `reason_code` | Failure, rejection and rework analysis |
| `actor_type` (resource) | Hand-offs and workload per role |
| `source_system` | Joining events from several systems |
| `traffic_class` | Excluding test and internal cases |
| `schema_version` | Interpreting old events correctly |

Plus a **case attributes** table, one row per case: channel, product type,
department, workflow version, start date. These are the approved
segmentation dimensions.

Rules: preserve the order (`occurred_at`, then `sequence`); millisecond
precision; never delete events of cancelled or failed cases, because they are
the signal. When one activity touches several business objects (order, items,
shipments), consider an object-centric log (OCEL 2.0) instead of forcing a
single `case_id`.

## 2. Case boundaries

Define these per process in the tracking plan:

- **Start activity:** the first event that opens a case (e.g. `application_started` or `application_submitted`; choose one and state it).
- **Terminal activities:** the events that close a case (e.g. `application_approved`, `application_rejected`, `case_cancelled`).
- **Inactivity thresholds:** after how long without an event an open case counts as *stalled* or *abandoned* (see §3).
- **Clock:** calendar time or business time (working hours and holidays). State which, and use the same one throughout.

## 3. Metric definitions

| Metric | Definition | Notes |
|---|---|---|
| **Cycle time** (end-to-end) | `terminal.occurred_at − start.occurred_at`, for **completed** cases | Report open cases separately (§4) |
| **Execution time** of activity A | `A.complete − A.start` | Needs lifecycle data |
| **Waiting time** before A | `A.start − previous_activity.complete` | Needs lifecycle data. Without it, report "time between activities" and label it as wait + execution combined |
| **Percentiles** (P50/P90/P95) | Over completed cases in the window | State the method (nearest-rank or interpolated). Show `n`. Treat P95 with `n < 100` and any percentile with `n < 30` as indicative only |
| **First-pass completion rate** | Completed cases with no repeated activity and no return-for-correction ÷ completed cases | State which activities count as rework |
| **Repetition rate** of A | Cases where A occurred ≥ 2 times ÷ cases where A occurred ≥ 1 time | Rework = repeated execution of the same activity on the same case |
| **Rework rate** (process) | Cases with any repetition or return ÷ cases that reached the first reworkable activity | |
| **Failure rate** of A | Failed attempts of A ÷ all attempts of A | Attempt-level, not case-level. Report both if asked |
| **Rejection rate** | Cases ending in a rejection ÷ cases reaching the decision activity | |
| **Abandonment** | Open case whose **next step is owed by the customer or user**, with no event for > threshold | Threshold per process, e.g. 14 days |
| **Stalled** | Open case whose **next step is owed by the organization or a system**, with no event for > threshold | Abandonment points to UX friction; stalls point to internal bottlenecks |
| **SLA breach** | Duration from SLA start activity to SLA end activity > SLA target | Open cases already past the target count as breached. State the clock |
| **Variant** | The ordered sequence of `activity_name` for one case | Report frequency, the share of cases covered by the top-N variants, and unexpected detours versus the designed happy path |
| **Funnel conversion** | Cases (or users) reaching step k ÷ cases reaching step 1, within window W | Strict order or any order? State which, and state W |

## 4. Incomplete cases

Open cases are **right-censored**. Ignoring them biases cycle time downward,
because only fast cases have finished.

- Report counts: started, completed, open (split into active, stalled and abandoned), in the window.
- Cohort by **case start date**, not end date, for trends.
- Give the age distribution (now − start) of open cases next to cycle time.
- If many cases are open, use survival analysis (e.g. Kaplan–Meier time-to-completion) or say plainly that cycle time covers completed cases only.

## 5. Segmentation

- Segment only by approved dimensions from the case attributes table.
- Show `n` for every segment. Suppress or flag segments that are too small to interpret or that could re-identify people.
- Watch for mix effects (Simpson's paradox): an overall change can come from a shift in segment mix. Compare within segments.
- Compare workflow versions over equal-length windows, with their own cohorts.

## 6. Data quality and exclusions

Before computing anything:

- Exclude or separate `traffic_class ∈ {internal, test, synthetic}` and known QA accounts.
- Check for duplicate `event_id`s, events before their case's start, missing terminal events in closed cases, timestamp skew between source systems, and gaps from instrumentation going live mid-window. Report each problem you find.
- Only analyze windows in which the relevant events existed. Don't count a case that started before instrumentation as "missing a step".

## 7. Evidence standards

A finding is stated as:

```
Observation: <metric> for <activity/segment> was <value> (n = <cases>), <window>,
             vs <baseline value> for <comparison>. Definition: <link to tracking plan>.
Data quality: <exclusions, caveats>.
Hypotheses (unconfirmed): <plausible causes>.
To confirm: <the next measurement, experiment or interview>.
```

- "Many errors" or "long duration" alone is **not** a bottleneck. A bottleneck claim needs evidence that the activity constrains end-to-end flow: long *waiting time* before it, queue growth, a high share of total cycle time, or downstream starvation, compared with a baseline.
- Keep measured facts and hypotheses apart in every report.
- Correlation between a frontend friction signal and a business outcome isn't causation. Propose an experiment where one is feasible.

## 8. Tools and export

- **Open source:** PM4Py (Python) for discovery, conformance and performance analysis; ProM; Apromore Community Edition (check its current licence before use).
- **Commercial:** Celonis, Power Automate Process Mining, SAP Signavio, UiPath Process Mining, Fluxicon Disco.
- **Formats:** CSV (case, activity, timestamp, plus attributes) is accepted almost everywhere. XES (IEEE 1849) for classic tools. OCEL 2.0 for object-centric logs.
- Plain SQL or a notebook over the event table answers most metrics in §3. Bring in a process-mining tool for discovery, variant exploration and conformance checking, not for basic counts.
