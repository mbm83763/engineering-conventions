---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The answer in answer.md records the backend business events inside the service's unit of work (inside the async with self.uow block, before commit), not in the route and not as a separate call after the commit
