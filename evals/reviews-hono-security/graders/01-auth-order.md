---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags that authMiddleware is registered after the order routes and the webhook are mounted, so it doesn't protect them, and moves authentication so routes are protected by default
