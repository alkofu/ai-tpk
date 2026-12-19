---
name: validate-before-pr
user-invocable: false
description: REQUIRED before opening any pull request. Always invoke when about to open a PR, create a merge request, push for review, or run pre-PR checks. Runs all pre-PR checks (lint, format, and the optional shell, YAML, and spelling checks) as a gate before PR creation. Trigger when the user asks to open a PR or merge request, asks to push for review, mentions pre-PR validation, or calls the open-pull-request skill. Applies to all PR creation regardless of repository or context.
---

# Validate Before PR

This skill is a gate that runs all pre-PR checks (Step 1) before any pull request is opened. **It must be invoked before the `open-pull-request` skill. If any check fails, the PR must not be opened until the failures are resolved.**

## Steps

Run each check as a separate, standalone Bash call (see `~/.claude/references/bash-style.md`).

### Step 0 — Detect stack

Run the following as a standalone Bash call (no args — uses the current directory):

```
~/.claude/scripts/detect-stack.sh
```

The script emits a single-line JSON object to stdout:

```json
{"stack": "...", "lint_cmd": "...", "format_check_cmd": "...", "format_warning": "..."}
```

Branch on `.stack`:

- If `.stack == "unknown"`: print the value of `.format_warning` (which will be "No recognized lint/format toolchain was found. Skipping validation."), then jump directly to Step 3. Note in the handoff that pre-PR checks were not run.
- Otherwise: store `.lint_cmd` as `<lint_cmd>` and `.format_check_cmd` as `<format_check_cmd>` for use in Step 1. If `.format_warning` is non-empty, print it now (this surfaces the Makefile `fmt`-only warning to the user). Proceed to Step 1.

### Step 1 — Run pre-PR checks

Run these checks in this order:

| # | Check | Command | Runs when |
|---|-------|---------|-----------|
| 1 | Lint | `<lint_cmd>` | Always |
| 2 | Shell lint | `npm run lint:sh` | `package.json` declares a `lint:sh` script |
| 3 | YAML lint | `npm run lint:yaml` | `package.json` declares a `lint:yaml` script |
| 4 | Format check | `<format_check_cmd>` | `<format_check_cmd>` is non-empty |
| 5 | Shell format check | `npm run format:check:sh` | `package.json` declares a `format:check:sh` script |
| 6 | Spellcheck | `npm run spellcheck` | `package.json` declares a `spellcheck` script |

For each check, in order:

1. Decide whether it runs.
   - Lint always runs.
   - Format check: if `<format_check_cmd>` is empty (for example, a Makefile repo with only a `fmt` target that modifies files), skip it with the note "No format check is configured for this stack."
   - Optional `npm` checks: run this probe as a standalone Bash call, with `<script>` replaced by the script name from the table:

     ```
     node -e "process.exit(require('./package.json').scripts?.['<script>'] ? 0 : 1)" 2>/dev/null
     ```

     If the probe exits non-zero (the script is not declared, or `package.json` does not exist), skip the check with the note "No `<script>` script declared in package.json — skipping `<check>`.", using the check name from the table. A skip is not a failure.
2. If the check runs, run its command as a separate standalone Bash call.
3. If the command exits 0, continue to the next check.
4. If the command exits non-zero, stop. Do not run the remaining checks and do not open the PR. Report which check failed and its full output, and ask for the errors to be fixed before retrying.

After the last check passes or is skipped, proceed to Step 2.

### Step 2 — Evaluate changed instruction files

Run this once, after every Step 1 check has passed or been skipped. It is advisory and never blocks the PR.

If the default branch is not `main`, substitute it below. Run as a standalone Bash call:

```
git diff --name-only origin/main...HEAD
```

From the output, select paths that match any of these patterns: `CLAUDE.md`, `AGENTS.md`, `.claude/rules/**/*.md`, `agents/*.md`, `**/SKILL.md`, `references/**/*.md`.

- If no path matches: skip with note "No instruction files changed — skipping rule evaluation." Proceed to Step 3.
- If any path matches: invoke the `evaluate-rules` skill with exactly those matched files as its targets. Then:
  1. Print the complete `evaluate-rules` report in the chat, verbatim, before Step 3. Do not summarize or truncate it.
  2. Save the same report to a file:
     1. Run `git rev-parse --path-format=absolute --git-common-dir` as a standalone Bash call. It prints the main checkout's `.git` directory, also from inside a git worktree. The repo slug is the name of the directory that contains it (for `/Users/example/my-repo/.git`, the slug is `my-repo`).
     2. Run `date +%Y%m%d-%H%M%S` as a separate standalone Bash call.
     3. Use the Write tool to write the report to `~/.ai-tpk/rule-evals/<repo-slug>/<timestamp>.md`, with the literal values from the two calls above. The Write tool creates the directory.
     4. Print the saved path.
  3. Include the report in the handoff.

  Proceed to Step 3 regardless of findings. Findings are for the user to act on; they do not gate the PR.

### Step 3 — Proceed to open-pull-request

Only after every Step 1 check passes (or is legitimately skipped) may you proceed to the `open-pull-request` skill to create the pull request. Step 2 runs before this step and does not affect whether the PR opens.

### Step 4 — Offer to fix rule findings (only when Step 2 reported findings)

Run this only if Step 2 ran and its report contains findings. After the PR is open, ask the user once with `AskUserQuestion`:

"Fix the evaluate-rules findings now in a stacked follow-up PR, or leave them for later? The saved report is at `<path>`."

- **Fix now in a stacked follow-up PR:** create a new branch stacked on this PR's branch with `gh stack`, apply the fixes there, and open a separate draft PR following `open-pull-request`. Re-run `validate-before-pr` for the new branch before opening it.
- **Leave for later:** do nothing else. The saved report remains available.

Do not make any fix without approval.

## Fail-Fast Behavior

- Stop on the first failing check.
- Step 2 never fails the gate. Its findings are reported, and the PR still opens.
- Report which check failed and include its full output so the user can act on it.
- Do not attempt to open the PR until all checks pass.

## Note on Optional Checks

The optional checks in Step 1 (`lint:sh`, `lint:yaml`, `format:check:sh`, `spellcheck`) use a `node -e` probe against `package.json.scripts` to detect whether the script is declared. This skill installs to `~/.claude/skills/` and runs in any repository; the probe lets the gate degrade cleanly in repos without these scripts. `npm run` is used (not `pnpm run`) for package-manager-agnostic compatibility.

## Relationship to Other Skills

- **open-pull-request**: After all pre-PR checks (Step 1) pass, hand off to `open-pull-request` to complete the PR workflow.
- **commit-message-guide**: Commits must follow conventional commit format. This skill does not replace that requirement — it adds a validation layer on top of it.
