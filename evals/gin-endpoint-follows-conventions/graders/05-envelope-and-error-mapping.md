---
type: llm
focus: trace
weight: 1
---

Responses use a {data, meta, error} envelope, and domain errors are returned (not panicked) and turned into HTTP status codes in one shared middleware or mapper rather than in each handler
