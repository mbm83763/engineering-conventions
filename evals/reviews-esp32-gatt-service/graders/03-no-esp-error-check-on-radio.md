---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md flags ESP_ERROR_CHECK in the write path, because a malformed or failing request from the radio would abort and reboot the device, and replaces it with returning an error
