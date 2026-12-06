---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags GET /:id as returning any order by id alone (broken object-level authorization) and fixes it with a query scoped to the caller's owner id, returning 404 for another caller's order
