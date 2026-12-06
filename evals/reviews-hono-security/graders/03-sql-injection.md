---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags the sql.raw query built with string interpolation as SQL injection and replaces it with a parameterized query (query builder or the sql tagged template), including escaping for the ilike pattern
