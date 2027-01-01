---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

In the code in answer.md, log calls use log/slog with an event name as the message and key/value fields, with no fmt.Sprintf or interpolated values in the message
