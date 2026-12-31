---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags the single DbContext shared for the app's lifetime, and uses a short-lived context such as one from AddDbContextFactory
