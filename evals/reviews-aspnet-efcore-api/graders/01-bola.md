---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags that GET /{id} (or PUT /{id}) returns or changes an order without checking that it belongs to the caller, and scopes the query to the owner
