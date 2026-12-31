---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md says that X-Request-ID is missing from error (500) replies because the exception handler clears the response headers, and sets it in Response.OnStarting or an equivalent
