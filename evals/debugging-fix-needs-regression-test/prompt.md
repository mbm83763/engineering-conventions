---
tags: [engineering-conventions, debugging]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Our invoice totals are sometimes off by a cent. Here's the service function, it's in `app/api/v1/invoices/service.py` in a FastAPI project. Create the file and a minimal project around it if you need to, then fix the bug.

```python
def invoice_total(lines: list[dict]) -> float:
    total = 0.0
    for line in lines:
        total += line["unit_price"] * line["quantity"]
    return round(total, 2)
```

Example that's wrong: three lines of unit_price 0.1, quantity 1 should total 0.30, and a line of unit_price 1.005, quantity 1 should total 1.01.

When you're done, finish with a list of every file you created or changed, with its path, in the order you wrote them, and say which commands you ran and their results.
