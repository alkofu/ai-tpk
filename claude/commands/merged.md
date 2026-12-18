---
description: Clean up the worktree and local branch for a PR that has been merged, then land on a fresh main
---

You are cleaning up after a merged pull request. This command discovers which worktree and
branch to remove, then performs the cleanup (prompting only when multiple candidates are
found). Follow every step below in order. All Bash commands must follow
`~/.claude/references/bash-style.md`.

**Note for DM:** Steps that perform write operations (destructive git commands) are marked
below. When DM is orchestrating, delegate them to Bitsmith per the DM delegation policy.
Otherwise, execute them directly, one command per Bash call.

Step 6b (post-merge verification) is read-only until the user approves a write. When DM is
orchestrating, DM runs its `gh` reads and asks its question itself, delegates read-only checks
to Tracebloom, and delegates approved writes to Bitsmith. In a plain session, the session does
all of it itself.

## Step 0 — Check session context

Before running any discovery logic, check whether `WORKTREE_PATH` and `WORKTREE_BRANCH` are
both present in the current session context (i.e., you already know them from the active
worktree session).

**If both are set:**
Print: `"Using session context: <WORKTREE_PATH> (<WORKTREE_BRANCH>)"`
Set `<worktree-path>` to `WORKTREE_PATH` and `<branch>` to `WORKTREE_BRANCH`. Proceed through
Step 1 (to identify `<main-path>` and verify the worktree exists), then skip directly
to Step 2.

**If not both set:**
Proceed to Step 1 (full discovery flow).

## Step 1 — Discover candidates

Run `~/.claude/scripts/merged-discover.sh` as a single Bash call. The script:
- Runs `git fetch --prune` and records success/failure.
- Captures `git worktree list --porcelain` and parses it in pure bash.
- Identifies the main worktree path (the first block in the porcelain output — **not**
  `git rev-parse --show-toplevel`, which returns the wrong value from inside a worktree).
- Builds the list of non-prunable worktrees whose paths start with `<main-path>/`.
- Detects gone-upstream branches using `git for-each-ref` plumbing internally (not
  `git branch -vv` — that format is undocumented and unstable).
- Computes `candidates`: the subset of worktree branches whose upstream is gone.
- Emits a single-line JSON object to stdout:

```json
{
  "main_path": "<absolute-path>",
  "fetch_ok": true,
  "worktrees": [
    { "path": "<absolute-path>", "branch": "<branch-name>" }
  ],
  "gone_branches": ["<branch-name>"],
  "candidates": ["<branch-name>"]
}
```

Extract `<main-path>` from `.main_path`.

**If arriving from Step 0 (session-context path):** Verify that `WORKTREE_PATH` appears
in the discovery output's `worktrees[*].path` list. If it does not, tell the user:
"Session context worktree not found in `git worktree list` output. Aborting." and stop.
If it does, proceed to Step 2.

**If `.fetch_ok` is `false`:** Warn the user that remote-gone detection is unavailable.
Then proceed with the branching rules below using whatever `candidates` the script produced
(which may be empty if the fetch failed).

**Branching on candidates and worktrees:**

- **If `.candidates | length == 1`:** Auto-select that branch. Find its worktree path by
  looking up the matching entry in `.worktrees[*]` where `.branch == candidates[0]`.
  Print: `"Identified merged branch via remote deletion: <branch> at <path>. Proceeding with cleanup."`
  Store as `<worktree-path>` and `<branch>`. Proceed to Step 2.

- **If `.candidates | length == 0` and `.worktrees | length == 0`:**
  Print: "No worktrees found to clean up." Stop here — do not continue to later steps.

- **If `.candidates | length == 0` and `.worktrees | length >= 1`:**
  Present the full `.worktrees` array as a numbered list (path and branch for each).
  Ask the user: "Multiple worktrees found. Which one was merged? Enter the number, or 'none' to abort."
  If the user answers `none` or provides an invalid selection, abort without making any changes.
  Store the selected candidate's path as `<worktree-path>` and branch as `<branch>`.

- **If `.candidates | length > 1`:**
  Present those candidates as a numbered list (branch name for each; look up the path
  from `.worktrees`).
  Ask the user: "Multiple worktrees found. Which one was merged? Enter the number, or 'none' to abort."
  If the user answers `none` or provides an invalid selection, abort without making any changes.
  Store the selected candidate's path as `<worktree-path>` and branch as `<branch>`.

## Step 2 — Change to the main repo directory

Before any destructive operations, change the working directory to `<main-path>` (from
Step 1). This is critical: if the current shell is inside `<worktree-path>`, removing that
worktree will destroy the cwd and cause all subsequent commands to fail.

All remaining steps (3 through 6b) must execute with `<main-path>` as the working directory.

## Step 3 — Remove the worktree [write operation — delegate to Bitsmith when DM is orchestrating]

Run (from `<main-path>`): `git worktree remove --force <worktree-path>`

The `--force` flag is used because the PR is already merged — any uncommitted local changes
in the worktree are expendable.

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

If the command fails, report the error to the user and abort. Do not continue to later steps.

## Step 4 — Delete the local branch [write operation — delegate to Bitsmith when DM is orchestrating]

**If `<branch>` is `(detached HEAD)`:** Skip this step entirely. There is no branch to delete.
Print: "Skipping branch deletion — worktree was in detached HEAD state."

**Otherwise:** Run (from `<main-path>`): `git branch -D <branch>`

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

If the command fails (e.g., the branch was already deleted or does not exist locally), report
the failure as a warning but do not abort — continue to Step 5.

## Step 5 — Checkout main [write operation — delegate to Bitsmith when DM is orchestrating]

Run (from `<main-path>`): `git checkout main`

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

If this fails, report the error and abort.

## Step 6 — Pull latest from origin [write operation — delegate to Bitsmith when DM is orchestrating]

Run (from `<main-path>`): `git pull origin main`

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

If this fails, report the error but do not treat it as fatal — the local checkout is already
on `main`.

## Step 6a — Auto-clean session plan files [write operation — delegate to Bitsmith when DM is orchestrating]

Check whether `SESSION_TS` is present in your conversation memory.

**If SESSION_TS is not available** (e.g., `/merged` was run in a new session without
worktree context): Skip this step silently. Do not list, prompt about, or delete any
plan files. Do not run `git rev-parse`, `ls`, or any other command. Proceed to Step 7.

**If SESSION_TS is available:**

Derive the current repo slug by running: `git rev-parse --show-toplevel`
Take the basename of the result. Store it as `<repo-slug>`.

List files matching the session timestamp in the plan directory:
`ls -1 ~/.ai-tpk/plans/<repo-slug>/{SESSION_TS}-* 2>/dev/null`

If no files match (command produces no output or the directory does not exist), skip
this step silently and proceed to Step 7.

If matching files exist, delete each file using `rm` (one call per file, not chained);
when DM is orchestrating, delegate these deletions to Bitsmith. Do not prompt the user. Do not
mention or touch any files that do not match `{SESSION_TS}-*`.

Store the list of deleted file names for use in Step 7's summary.

(When DM is orchestrating, file deletions must be delegated to Bitsmith.)

## Step 6b — Post-merge verification

Runs after the cleanup, so a slow verification never holds up worktree removal. It is silent
when no merged PR has a `## Post-merge verification` section.

**Find the merged PRs.** Use `MERGED_PR_NUMBERS` from session context when present (bottom
first), else `MERGED_PR_NUMBER`. For each number, run
`gh pr view <n> --json number,title,body,mergeCommit` (one Bash call per PR). With neither in
session context and `<branch>` not `(detached HEAD)`, run
`gh pr list --head <branch> --state merged --limit 1 --json number,title,body,mergeCommit`.
Otherwise skip this step silently. On a lookup failure, print one warning line and skip.

**Extract the section.** From the `## Post-merge verification` heading line up to the next level-2
heading (a line starting with two `#` characters and a space), the first closing-keyword line (`Close`, `Closes`, `Closed`, `Fix`,
`Fixes`, `Fixed`, `Resolve`, `Resolves`, or `Resolved` followed by `#N`), or the end of the
body. The section has a `Ready when:` line and item bullets of the form
`- <what> — <where: environment and tool> — expect <result>`. A section without item bullets
counts as absent. When no PR has a section, proceed to Step 7 with no output.

**Ask, once per PR that has a section, bottom first.** Show the PR number, title, `Ready when:`
line, and items, then ask: list / run / skip. In a plain session ask inline; when DM is
orchestrating use `AskUserQuestion`. An item is runnable when it is not marked `(write)` and
names both an environment and a tool. Recommend **run** when at least one item is runnable,
otherwise **list**.

- **list:** print the items as a checklist for the user. Make no tool calls.
- **skip:** print nothing further for that PR.
- **run:** follow the readiness check and the run rules below.

**Readiness.** `Ready when: immediately on merge` means ready. Otherwise check the signal once,
read-only, using `mergeCommit.oid` where the signal refers to the merge commit. When it is not
met, ask: wait (check again when the user replies), defer (print the items as a list), or run
anyway. When the line is missing, or the signal cannot be checked with the available tools, ask
whether the change is live: yes or defer.

**Run rules (both modes).**

- MCP tools first, with the environment passed explicitly on every call (`context`,
  `profile_name` and `region`, project, or the per-environment server). Use the CLI only when
  MCP is unavailable or fails, and then pass the environment on the command line. Never rely on
  a current or default context. Use the read-only server, profile, or flag when two exist.
- An item that names no environment is not run; report it as `manual`. An item whose named tool
  is unavailable is also `manual`, not `fail`.
- A `(write)` item never runs without approval: show the target, the exact change, and its
  effect, and wait. An approval covers only that action.
- Report per item: `pass` (observed matches expected), `fail` (expected versus observed), or
  `manual` (with the reason). Do not retry, fix, or file issues on a failure; suggest `/bug` for
  investigation. A failure never aborts `/merged`.

**Run — plain session.** The session performs the readiness check and the items itself, with
no delegation.

**Run — DM orchestrating.** DM makes no MCP calls itself.

- Delegate the readiness check and every runnable item to Tracebloom in one delegation. Include
  a Worktree Context Block with `WORKING_DIRECTORY: <main-path>` and
  `WORKTREE_BRANCH: (none — post-merge verification)`, the PR number, the merge commit SHA, the
  `Ready when:` line, and the items. Instruct Tracebloom to check readiness first and halt with
  "not live" when the signal is not met, otherwise to run each item as a test and record one
  Evidence entry per item.
- When Tracebloom reports "not live", ask wait / defer / run anyway; wait re-delegates.
- Map each Evidence entry to `pass`, `fail`, or `manual`. Do not route on Tracebloom's
  "Recommended next action": no Pathfinder or Bitsmith fix pipeline starts.
- For `(write)` items, DM shows the target, exact change, and effect and asks for approval per
  action. Delegate approved CLI writes to Bitsmith with the environment passed explicitly. List
  writes that need an MCP tool as `manual`.

Print the per-item results for each PR inline. Store each PR's outcome (`run` with its pass, fail, and manual counts, `listed`, `skipped`, or `deferred (not live)`) for Step 7; when the step found no section or was skipped silently, store `none`.

## Step 7 — Report final summary

Format the summary using Template D (Post-Merge Cleanup) from `~/.claude/references/completion-templates.md`.

Populate the fields as follows:
- **PR** and **Merge method:** Include these lines only when `MERGED_PR_NUMBER` is present in session context (i.e., `/merged` was chained from `/merge-pr`). Omit both lines when `/merged` is run standalone.
- **Worktree removed:** `<worktree-path>`, or "N/A" if no worktree was found.
- **Branch deleted:** `<branch>`, or "skipped (detached HEAD)" if Step 4 was skipped, or "skipped (see warning)" if Step 4 failed.
- **Current branch:** main (up to date)
- **Plan files cleaned:** the list of deleted file names from Step 6a, or "none" if Step 6a found no files, or "skipped (no SESSION_TS)" if Step 6a was skipped entirely.
- **Post-merge verification:** the outcomes stored by Step 6b, one entry per PR bottom first joined by semicolons in the value set from Template D, or `none`.
- **Token usage:** Derive the current repo slug as in Step 6a. Then run (single Bash call):

  ```
  bash ~/.claude/scripts/token-summary.sh <repo-slug>
  ```

  The script (a) checks a pre-computed cache written by the talekeeper Stop hook, and if unavailable falls back to listing chronicle files for the repo by modification time, selecting the most recent, slurping all newline-delimited JSON records, filtering to records that have an `input_tokens` key, reducing the four token fields, and formatting the totals. If no chronicle file is found or `jq` exits non-zero, the script outputs "unavailable" — report "unavailable".
