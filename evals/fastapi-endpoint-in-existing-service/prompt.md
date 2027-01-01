---
tags: [engineering-conventions, backend]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

Add a `payments` feature to this FastAPI service: `GET /api/v1/payments/{payment_id}` returns a payment only if it belongs to the authenticated customer. A payment has an id, a customer id, an invoice id, an amount in minor units, a currency and the time it was created. Follow the structure the service already has, and include tests.

When you're done, finish with a list of every file you created or changed, with its path.
