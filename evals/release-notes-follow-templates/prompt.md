---
tags: [engineering-conventions, release]
max_turns: 20
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

I just fixed the bug where invoice totals were off by a cent: the service used float and now uses Decimal with ROUND_HALF_UP. Nothing else changed — no config, no SQL. Bump the version, write the release notes, and tell me the commit message to use.

When you're done, finish with a list of every file you created or changed, with its path.

Input files: pyproject.toml, CHANGELOG.md, docs/patch-notes/0.2.0.md
