---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md ensures disconnect() and close() are called on every path, including errors, timeouts and cancellation (for example in a finally block), and links leaked connections to the reconnect failures testers reported
