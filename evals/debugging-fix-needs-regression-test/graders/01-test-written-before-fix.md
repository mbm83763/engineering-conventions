---
type: llm
focus: trace
weight: 1
---

A test reproducing a wrong total (for example the 1.005 line) was written before service.py was changed: the final message's file list, or the order of writes in the trace, puts the test file before the fix
