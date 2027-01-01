---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

In the code in answer.md, responses use a {data, meta, error} envelope, and domain errors are returned (not panicked) and turned into HTTP status codes in one shared middleware or mapper rather than in each handler
