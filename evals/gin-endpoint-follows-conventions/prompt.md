---
tags: [engineering-conventions, backend, go]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Start a small Go service with Gin in the current directory with one feature: `invoices`. I need `GET /api/v1/invoices/:invoice_id` that returns an invoice only if it belongs to the authenticated customer. Use SQLite (modernc.org/sqlite) with a temp-file database for now, and a fake auth middleware that reads the customer id from an `X-Customer-Id` header. Include tests.

When the code is finished, copy the full, unshortened code of every source and test file into `answer.md` in the current directory, each under its path. Then finish with a list of every file you created, with its path, and say which commands you ran and their results.
