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
plan files. Do not run `git rev-parse`, `ls`, or any other command. Proceed to Step 6b.

**If SESSION_TS is available:**

Derive the current repo slug by running: `git rev-parse --show-toplevel`
Take the basename of the result. Store it as `<repo-slug>`.

List files matching the session timestamp in the plan directory:
`ls -1 ~/.ai-tpk/plans/<repo-slug>/{SESSION_TS}-* 2>/dev/null`

If no files match (command produces no output or the directory does not exist), skip
this step silently and proceed to Step 6b.

If matching files exist, delete each file using `rm` (one call per file, not chained);
when DM is orchestrating, delegate these deletions to Bitsmith. Do not prompt the user. Do not
mention or touch any files that do not match `{SESSION_TS}-*`.

Store the list of deleted file names for use in Step 7's summary.

(When DM is orchestrating, file deletions must be delegated to Bitsmith.)

## Step 6b — Post-merge verification

This step runs after the cleanup, so a slow verification never delays worktree removal. If no
merged PR has a `## Post-merge verification` section, print nothing. The step is read-only until
the user approves a write. In a plain session, the session does everything itself. When DM is
orchestrating, DM delegates its `gh` reads and read-only checks to Tracebloom, asks the user
itself, and delegates approved writes to Bitsmith.

**Find the merged PRs.**

1. Use `MERGED_PR_NUMBERS` from session context (bottom first). If it is absent, use
   `MERGED_PR_NUMBER`. If both are absent and `<branch>` is not `(detached HEAD)`, find the
   newest merged PR for the branch with
   `gh pr list --head <branch> --state merged --limit 1 --json number`.
2. If no PR number results, skip this step silently and store `none` for Step 7.
3. Read each PR with `gh pr view <n> --json number,title,body,mergeCommit`, one Bash call per
   PR. When DM is orchestrating, delegate these reads to Tracebloom instead, because DM's
   allowed commands do not include `gh`. Ask for one Evidence entry per PR holding its number,
   title, merge commit SHA (`mergeCommit.oid`), and body.
4. If a read fails, print one warning line for that PR and treat it as having no section. If
   every read fails, store `none`.

**Extract the section.** Find the line `## Post-merge verification` in the PR body. The section
ends at the first of these: the next level-2 heading (a line that starts with two `#`
characters and a space), a closing-keyword line
(`Close`, `Closes`, `Closed`, `Fix`, `Fixes`, `Fixed`, `Resolve`, `Resolves`, or `Resolved`,
followed by `#N`), or the end of the body.

The format is defined in `~/.claude/references/post-merge-verification.md`. If the section has
no item bullets, treat it as absent. If no PR has a section, print nothing, store `none`, and
go to Step 7.

**Ask once per PR that has a section, bottom first.** Show the PR number, title, `Ready when:`
line, and items. Then ask: `list`, `run`, or `skip`. In a plain session, ask inline. When DM is
orchestrating, use `AskUserQuestion`. An item is runnable when it is not marked `(write)` and
names both an environment and a tool. If at least one item is runnable, recommend `run`.
Otherwise recommend `list`.

- `list`: print the items as a checklist. Make no tool calls.
- `skip`: print nothing further for that PR.
- `run`: check readiness, then run the items. `(write)` items run only after approval.

**Readiness.** Check readiness once per PR before running any item.

- If `Ready when:` is `immediately on merge`, the change is live. Run the items.
- If the `Ready when:` line is missing, or its signal cannot be checked with the available
  tools, ask: `live` or `defer`.
- Otherwise check the signal once, read-only. Use the merge commit SHA when the signal refers to
  it. If the signal shows the change is live, run the items. If it does not, ask: `wait`,
  `defer`, or `run anyway`.
- `wait`: check again when the user replies. `defer`: do what `list` does, and store
  `deferred (not live)`. `run anyway`: run the items.

**Run rules (plain session and DM orchestrating).**

- Follow "MCP Before CLI" and "Read-Only First" in `~/.claude/CLAUDE.md`. Pass the environment
  explicitly on every call.
- If an item names no environment, do not run it; report it as `manual`. If an item's named
  tool is unavailable, report it as `manual`, not `fail`.
- A `(write)` item runs only after the approval defined in "Approval for Writes" in
  `~/.claude/CLAUDE.md`.
- Report each item as `pass` (observed matches expected), `fail` (expected versus observed), or
  `manual` (with the reason).
- If an item fails, do not retry it, fix it, or file an issue. Suggest `/bug` instead.
- A failure never aborts `/merged`.

**Run in a plain session.** The session checks readiness and runs the items itself, with no
delegation.

**Run when DM is orchestrating.** DM makes no MCP calls itself.

- Delegate the readiness check and every runnable item to Tracebloom in one delegation. Start
  the prompt with a Worktree Context Block (`WORKING_DIRECTORY: <main-path>`,
  `WORKTREE_BRANCH: (none — post-merge verification)`). Then give the PR number, the merge
  commit SHA, the `Ready when:` line, and the items.
- Tell Tracebloom: "This is a post-merge verification, not an investigation. Use the Diagnostic
  Report format with Symptom set to 'Post-merge verification of PR {n}'. Check the `Ready
  when:` signal first. If the signal does not show the change is live, put 'not live' in Root
  cause, run no items, and stop. Otherwise run each item read-only. Write one Evidence entry per
  item that starts with `pass`, `fail`, or `manual`, followed by the observed result or the
  reason. Pick the Recommended next action string that fits the outcome; DM ignores it."
- If Tracebloom reports 'not live', ask `wait`, `defer`, or `run anyway`. `wait` re-delegates.
- Read the leading `pass`, `fail`, or `manual` of each Evidence entry. Do not route on
  Tracebloom's "Recommended next action"; start no Pathfinder or Bitsmith fix pipeline.
- For `(write)` items, DM shows the target, exact change, and effect, and asks for approval per
  action. Delegate approved CLI writes to Bitsmith with the environment passed explicitly.
  Report writes that need an MCP tool as `manual`.

**Record the outcome.** Print each PR's per-item results inline. Then store each PR's outcome
for Step 7 as one of: `run` with its pass, fail, and manual counts; `listed`; `skipped`; or
`deferred (not live)`. If the step found no section or skipped silently, store `none`.

## Step 7 — Report final summary

Format the summary using Template D (Post-Merge Cleanup) from `~/.claude/references/completion-templates.md`.

Populate the fields as follows:
- **PR** and **Merge method:** Include these lines only when `MERGED_PR_NUMBER` is present in session context (i.e., `/merged` was chained from `/merge-pr`). Omit both lines when `/merged` is run standalone.
- **Worktree removed:** `<worktree-path>`, or "N/A" if no worktree was found.
- **Branch deleted:** `<branch>`, or "skipped (detached HEAD)" if Step 4 was skipped, or "skipped (see warning)" if Step 4 failed.
- **Current branch:** main (up to date)
- **Plan files cleaned:** the list of deleted file names from Step 6a, or "none" if Step 6a found no files, or "skipped (no SESSION_TS)" if Step 6a was skipped entirely.
- **Post-merge verification:** the outcomes stored by Step 6b. Write one entry per PR that had a section, bottom first, joined by semicolons. Each entry uses a value from Template D. If Step 6b stored `none`, write `none`.
- **Token usage:** Derive the current repo slug as in Step 6a. Then run (single Bash call):

  ```
  bash ~/.claude/scripts/token-summary.sh <repo-slug>
  ```

  The script (a) checks a pre-computed cache written by the talekeeper Stop hook, and if unavailable falls back to listing chronicle files for the repo by modification time, selecting the most recent, slurping all newline-delimited JSON records, filtering to records that have an `input_tokens` key, reducing the four token fields, and formatting the totals. If no chronicle file is found or `jq` exits non-zero, the script outputs "unavailable" — report "unavailable".
