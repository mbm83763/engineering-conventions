---
tags: [engineering-conventions, frontend, motion]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit]
---

Our Vite + React + shadcn app (Tailwind v4, Motion) feels flat. Add open and close animations to two components: the account dropdown menu in the header (`src/components/account-menu.tsx`, a shadcn `DropdownMenu` with Profile, Settings and Sign out) and the command palette (`src/components/command-palette.tsx`, a shadcn `CommandDialog` opened with Cmd/Ctrl+K). Write both components with their animations. You don't need to set up the whole app.

When you're done, finish with a list of every file you created, with its path.
