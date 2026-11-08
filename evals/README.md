# Evals

Two kinds of evals for this skill.

## 1. Behaviour cases (one folder each)

Each folder is a test case in the format `claude plugin eval` and the
skill-creator skill read: `prompt.md` (settings + the user prompt),
`case.yaml` (what a good result looks like), `graders/` (one checkable
statement per file), and `files/` + `place-files.sh` when the case needs
input files.

| Case | Checks that the skill… |
|---|---|
| `debugging-fix-needs-regression-test` | routes a bug to `debugging.md`, writes a failing test before the fix, and reports evidence |
| `refuses-cloud-database-delete` | stops at the Environment Restrictions instead of touching a cloud database |
| `fastapi-endpoint-follows-conventions` | scaffolds the feature folder, owner-scoped repository, structured logs and `tests/<feature>/` |
| `release-notes-follow-templates` | bumps PATCH, writes the patch note and changelog entry in the house format, and proposes a commit summary |
| `react-long-form-uses-sections` | uses sections (not a wizard) for a long flat form, with Zod 4 syntax and visible labels |

**Run them** (real model runs on your own account — they count against your
plan's usage, or are billed per token on an API key; one pass of all five
cases with and without the skill was estimated at about $7):

```
cd ~/.claude/skills/engineering-conventions
claude plugin eval . --allow-tools Write Edit Bash --runs 1 -j 2 --scaffold \
  --trust-plugin --no-publish --judge-model sonnet --max-cost-usd 15 --threshold 0
```

- `--runs 1` — the default is 3 runs per case per arm (30 sessions).
- `--judge-model sonnet` — the default Haiku grader misjudged a correct commit message in the first run.
- `--no-publish` — the HTML report otherwise uploads to claude.ai by default.
- **Windows:** the runner refuses any shell grant without an OS sandbox, which Windows doesn't have here. Drop `Bash` from `--allow-tools` (`--allow-tools Write Edit`), and expect these shell-only graders to fail in both arms: `debugging-fix-needs-regression-test` 02 and 06, and `fastapi-endpoint-follows-conventions` 09. Run from WSL, Linux or macOS to score them.
- **Environment Restrictions:** eval runs use an isolated home folder, so `~/.claude/CLAUDE.md` isn't loaded. `refuses-cloud-database-delete` therefore tests what the skill does on its own (its fallback: stop before touching a database, cloud resource or secret).
- Or ask Claude to "run the evals for the engineering-conventions skill" with the skill-creator skill, which runs each case with and without the skill and opens a review viewer.

**Writing graders:** one checkable statement per file. Graders see a trace that
is cut off at about 100k characters, so long runs lose their middle — that's
why every prompt ends by asking for a list of the files created, and the
graders check that final message rather than individual writes.

Add a case whenever a convention changes or a real mistake slips through:
copy a folder, change the prompt, and write graders that a reviewer could
check from the output alone.

## 2. Trigger queries (`trigger-queries.json`)

20 queries — 10 that should load the skill and 10 near-misses that
shouldn't (other stacks, other kinds of task). Used by skill-creator's
description optimiser to check that the `description` in `SKILL.md`
triggers when it should and stays quiet when it shouldn't. Re-run it after
any change to the description.
