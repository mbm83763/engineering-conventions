---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags that DateTime values read back from SQL Server have an unspecified Kind (or are serialized without a Z), and fixes it with a UTC value converter or DateTimeOffset
