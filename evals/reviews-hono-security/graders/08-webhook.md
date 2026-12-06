---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags that the webhook signature is computed over re-serialized JSON rather than the raw body, and compared with !== instead of a constant-time comparison, and adds a timestamp window or replay protection
