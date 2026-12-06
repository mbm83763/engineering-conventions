---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags passing the raw request body to .set() as mass assignment and replaces it with a strict per-operation schema (for example z.strictObject) that allows only specific fields
