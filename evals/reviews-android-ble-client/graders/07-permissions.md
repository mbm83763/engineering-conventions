---
type: llm
focus:
  source: file
  path: answer.md
weight: 1
---

The review in answer.md makes a reasoned decision about BLUETOOTH_SCAN and location: it either declares neverForLocation (ideally noting that some beacon advertisements can then be filtered, so it must be tested), or explains why location permission is kept on Android 12+. In either case it limits the legacy ACCESS_FINE_LOCATION request to API 30 and below unless it gives a reason to keep it
