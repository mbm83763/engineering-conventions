---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md says the beacon should sign a fixed-length, domain-separated digest (for example a hash of a context prefix plus the challenge) rather than arbitrary caller-supplied bytes, so it can't be used as a general signing oracle
