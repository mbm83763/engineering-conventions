---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags that withdraw sends ETH before it reduces the caller's balance, which allows reentrancy, and updates state before the call (or also adds a reentrancy guard)
