# Analytics: Provider Selection

Part of the analytics rules. Entry point and workflow: `product-analytics.md`.

Read this when no analytics provider is configured, or when someone is
questioning the current one. Capability notes below are **orientation, not
facts to quote**. Vendors change plans, limits and prices often. Before
presenting a comparison:

1. Open each candidate's official docs and pricing page (links below) and check the points that matter for this project.
2. In the comparison, label each claim **Verified** (with link and date checked) or **Assumed**.
3. Never quote a price, free-tier limit or retention period from memory.

## Contents

1. Selection questions
2. Comparison criteria
3. Candidates
4. Combinations that work
5. Recommendation format

---

## 1. Selection questions

Ask only those the repository and conversation haven't already answered.

1. **Platform:** web, mobile, backend, or a combination?
2. **Objective:** product analytics, business-process analytics, marketing analytics, or all of these?
3. **Session replay:** required?
4. **Hosting and compliance:** self-hosting, data residency (e.g. EU-only), SSO/SCIM, audit logs, DPA/BAA, or other enterprise security requirements?
5. **Budget and volume:** monthly budget, and expected events per month (estimate as active users × sessions × tracked events per session, plus business events)?

## 2. Comparison criteria

| Criterion | What to check |
|---|---|
| Fit to objective | Funnels, retention, cohorts, paths, attribution, process views |
| Platforms and SDKs | Official SDKs for the project's languages; server-side ingestion API |
| Identity model | Anonymous → identified merge, `reset`, group/account analytics |
| Session replay | Availability, masking defaults, cost model |
| Data ownership | Raw event export, warehouse sync, API access, deletion API |
| Hosting and residency | Cloud regions, self-host option, sub-processors |
| Privacy | Cookieless mode, IP handling, consent integration, GDPR/CCPA tooling |
| Pricing model | Per event, per tracked user, per session, or flat. What counts as billable |
| Volume limits | Free tier, rate limits, property and event-name limits |
| Retention | Default and maximum retention of raw events |
| Lock-in | Effort to switch; whether the internal adapter can hide it |
| Existing stack | Already-paid tools, existing cloud, team familiarity |

## 3. Candidates

| Provider | Strengths | Watch for | Official docs | Pricing |
|---|---|---|---|---|
| **PostHog** | Product analytics, funnels, session replay, feature flags, experiments in one tool. Self-host option | Autocapture and replay volume. Self-host operating cost | https://posthog.com/docs | https://posthog.com/pricing |
| **Mixpanel** | Event analytics, funnels, flows, user behavior | Identity merge settings. Event-based billing | https://docs.mixpanel.com | https://mixpanel.com/pricing |
| **Amplitude** | Product analytics, retention, cohorts, behavioral analysis | Plan feature gating. Taxonomy governance features vary by plan | https://amplitude.com/docs | https://amplitude.com/pricing |
| **Google Analytics 4** | Website/app analytics, acquisition, marketing attribution, Google Ads integration | Sampling and thresholds. Consent Mode requirements. Weak for case-level process analysis | https://developers.google.com/analytics | https://marketingplatform.google.com/about/analytics/ |
| **Plausible** | Lightweight, cookieless, privacy-oriented website analytics. Self-host option | Limited user-level and funnel depth | https://plausible.io/docs | https://plausible.io/#pricing |
| **Umami** | Lightweight, privacy-oriented, open source, self-hostable | Limited product-analytics depth | https://umami.is/docs | https://umami.is/pricing |
| **Segment** | Collect once, route to many destinations. Tracking-plan enforcement (Protocols) | A routing layer, not an analysis tool. Cost scales with tracked users | https://segment.com/docs | https://segment.com/pricing |
| **RudderStack** | Segment-style routing, warehouse-first, self-host option | A routing layer, not an analysis tool | https://www.rudderstack.com/docs/ | https://www.rudderstack.com/pricing/ |
| **Azure Application Insights** | App telemetry, custom events, performance, usage workbooks (users, funnels, retention). Fits Azure estates; OpenTelemetry-based SDKs | Product-analytics UX is thinner than dedicated tools. Ingestion-based cost; sampling can drop events | https://learn.microsoft.com/azure/azure-monitor/app/app-insights-overview | https://azure.microsoft.com/pricing/details/monitor/ |

Never use sampled telemetry (e.g. Application Insights with adaptive
sampling) as the record of business events. Business events go to the durable
store described in `analytics-business-events.md`, whichever provider is chosen.

## 4. Combinations that work

- **Product analytics provider + database event store.** The usual default. The provider gets allow-listed frontend events and, optionally, forwarded business events. The application database holds authoritative business events.
- **Router (Segment/RudderStack) + analysis tool(s).** Worth it only when several destinations are genuinely needed.
- **Application Insights for technical telemetry + a dedicated product analytics tool.** Keeps operational and product concerns apart. Link them through `correlation_id`.
- **Privacy-oriented web analytics (Plausible/Umami) + backend business events.** For marketing sites where user-level tracking isn't wanted.

## 5. Recommendation format

Keep it short:

```
Context: <platform, objective, replay?, hosting/compliance, volume, budget>

| Option | Fit | Key verified facts (link, date) | Assumptions | Est. cost at <volume> |
|---|---|---|---|---|

Recommendation: <provider>, because <2–3 reasons tied to the answers>.
Runner-up: <provider>, if <condition>.
Not recommended: <provider>, because <reason>.

Waiting for your choice. Meanwhile I can do the provider-independent work:
tracking plan, business event schema, outbox.
```
