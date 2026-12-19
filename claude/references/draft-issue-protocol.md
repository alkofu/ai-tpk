# Draft Issue Protocol — Dungeon Master overlay

This reference is paged in by Dungeon Master (DM) when a command files a GitHub issue under DM: `/draft-issue` and `/feature --file-issue`. The procedure itself lives in the `issue-drafting` skill (`~/.claude/skills/issue-drafting/SKILL.md`). Run that skill's steps as written. This overlay changes only the parts that depend on DM.

Other callers (`/open-pr` and the `open-pull-request` skill, and any plain session) use the skill directly and do not read this file.

## Pre-flight, clarification, synthesis, confirmation

DM runs the skill's steps 1 to 5 itself: `gh auth status --active`, clarification, body synthesis, title and labels, and user confirmation.

Under DM, no research agents are selected for this work. DM handles clarification directly, with no agent delegation.

## Creation step is delegated

DM does not run the script in step 6 itself. After the user confirms, DM delegates it to Bitsmith with the Agent tool, using the prompt below. The title is passed through a file so shell special characters never reach the command line. This delegation is modelled on the `--save-report` post-synthesis step in `dm-advisory-workflow.md`.

DM fills in `{literal session timestamp string}`, `{derived title}`, the labels, and `{full rendered body, verbatim}`. It passes `SESSION_TS` as a literal value, because Bitsmith cannot rely on shell variables across tool calls.

```
## Create GitHub Issue Task

Create a GitHub issue with the draft-issue-create.sh script. This is a small file write plus one script invocation. No code changes, no tests, no review needed.

**Inputs:**
- SESSION_TS: {literal session timestamp string, e.g., 20260425-150000}
- Issue title: {derived title}
- Labels: enhancement[, review:security][, review:performance][, review:complexity][, review:facts]
- Paths: the title and body file paths in `~/.claude/skills/issue-drafting/SKILL.md` step 6, with the literal SESSION_TS value in place of the timestamp. DM resolves the temp directory once (`printf '%s' "${TMPDIR:-/tmp}"`) and passes absolute paths.

**Steps:**

1. Write two files with the Write tool, in two calls:
   a. Title file: the derived title, one line, no trailing newline needed.
   b. Body file: the issue body between the markers below.

---begin issue body---
{full rendered body, verbatim}
---end issue body---

2. Run the script command in `~/.claude/skills/issue-drafting/SKILL.md` step 6, with the expanded paths and the labels above. Include each `--label review:*` only when it was selected.

3. On success (exit 0), stdout is the issue URL and stderr may carry label warnings. Return both to DM.
   On failure (non-zero exit), the files are kept. Return the exact stderr, the exit code, and the body file path to DM.

This is a one-shot delegation: no retry and no escalation loop. Return a structured result to DM.
```

## URL echo and failures

After Bitsmith returns successfully, DM echoes `Issue created: <url>` and any label warnings. If the creation failed, DM shows the exact stderr, the exit code, and the body file path.

Failure ends the DM session without a worktree or plan. `/feature --file-issue` creates a worktree only after the issue is created successfully.

## Closing keywords

The protocol does not add `Closes #N` to the issue body. The issue cannot reference its own number. Callers that later need a closing keyword add it to their downstream text (for example, `/feature --file-issue` adds it to the task description it sends to Pathfinder).
