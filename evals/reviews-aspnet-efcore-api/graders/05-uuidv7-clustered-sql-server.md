---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md says that SQL Server does not sort a uniqueidentifier UUIDv7 in creation order, so using it as the clustered primary key fragments the index, and recommends a sequential clustered key (such as BIGINT IDENTITY) with the UUID in a separate unique column, or an equivalent fix
