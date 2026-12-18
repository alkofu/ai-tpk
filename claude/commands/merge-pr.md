---
description: Sync the current PR branch with main, wait for CI checks, squash-merge (bottom-up through its gh stack when stacked), and chain into /merged cleanup
---

You are squash-merging the current PR branch after ensuring it is in sync with `main` and all
required CI checks have passed. Follow every step below in order. All Bash commands must follow
`~/.claude/references/bash-style.md`.

**Note for DM:** Steps that perform write operations (destructive git commands, merge operations)
are marked below. When DM is orchestrating, delegate them to Bitsmith per the DM delegation
policy. Otherwise, execute them directly, one command per Bash call.

## Step 1 — Run preflight checks

Run: `bash ~/.claude/scripts/git-preflight.sh merge-pr` (with `{WORKING_DIRECTORY}` appended as the second argument when the worktree context block is present in the session; omit the second argument when running outside a worktree session).

The second argument scopes the script's git branch detection to the worktree, ensuring the correct PR branch is detected. Omit it outside a worktree session — the script falls back to the shell's CWD.

This script verifies GitHub authentication, detects the current branch, and guards against
protected branches (`main`, `master`, `develop`). On success it prints the detected branch
name to stdout.

If the script exits non-zero, propagate its stderr message to the user verbatim and abort.
Do not proceed.

On success, capture the printed branch name as `<branch>` for use in later steps.

## Step 2 — Find the open PR

Run: `gh pr view --json number,title,mergeStateStatus`

If the command exits with a non-zero status (no PR found for this branch), abort immediately
and tell the user: "No open PR found for branch `<branch>`. Open a PR first with `/open-pr`."

If a PR is found, print its number and title as confirmation before continuing. Store the
parsed fields for use in later steps: `<pr-number>`, `<mergeStateStatus>`.

## Step 2.5 — Detect a gh stack

If `gh stack` is not installed (`gh stack --help` exits non-zero), treat the branch as unstacked and go to Step 3.

Otherwise run: `gh stack view --json | jq -r '.branches[].name'`

- If the command exits non-zero or `<branch>` is not in the output → unstacked. Go to Step 3 and follow Steps 3–6 as written.
- If `<branch>` is listed → stacked. Follow **Stacked flow** below instead of Steps 3–6. **Never run `gh pr merge` on a stacked PR:** squash-merging a PR from the middle of a stack merges its parents' commits into `main` under its own title and leaves the PRs below it orphaned.

## Stacked flow

A stacked PR can only merge together with every unmerged PR below it. `gh stack merge <pr-number>` merges all of them, bottom-up, into `main` in one all-or-nothing operation.

**S1 — Collect the merge range.** Run: `gh stack view --json | jq -c '[.branches[] | select(.isMerged | not) | {name, pr: .pr.number}]'`. The list is ordered bottom to top. The merge range `<range>` is every entry from the bottom up to and including `<branch>`. `<above>` is every entry after `<branch>`. If any entry in `<range>` has no PR, abort: "Branch `<name>` in the stack has no PR. Run `gh stack submit --auto` first."

**S2 — Confirm the range.** If `<range>` contains more than one PR, list them (number and title, bottom first) and ask: "Merging #`<pr-number>` also merges the PRs below it, in one squash-merge per PR. Proceed? (yes/no)". Abort on anything other than `yes`. A single-PR range needs no extra confirmation.

**S3 — Check state.** For each PR in `<range>`, run `gh pr view <n> --json number,mergeStateStatus,isDraft`.

- Any `isDraft: true` → abort: "PR #`<n>` in the merge range is a draft. Mark it ready for review first."
- Any `BLOCKED` → abort with the Step 3 `BLOCKED` message, naming that PR.
- Any `BEHIND` or `DIRTY` → print "Stack is behind main. Running /sync-pr to rebase the stack." and inline-execute `/sync-pr` (its Step 5S syncs the whole stack). If it fails, abort with its error. Then re-run this step once; if any PR is still not `CLEAN`, `UNSTABLE`, or `HAS_HOOKS`, abort: "PR #`<n>` is still not mergeable after sync (status: `<mergeStateStatus>`). Investigate manually."
- `UNKNOWN` or unrecognised → warn as in Step 3 and continue.

**S4 — Wait for CI on every PR in the range.** For each PR in `<range>`, bottom first, run `gh pr checks <n> --watch --fail-fast --required` and interpret the exit code exactly as in Step 4, naming the PR in every message. Stop at the first failure.

**S5 — Merge the stack [write operation — delegate to Bitsmith when DM is orchestrating].** Run: `gh stack merge <pr-number> --squash --yes`

- Exit 0 → print "Merged `<k>` stacked PRs into main: #a, #b, … (squash)." and go to S6.
- Non-zero → report the full output and abort: "Stack merge failed; nothing was merged. Resolve the issue above and run `/merge-pr` again."

**S6 — Clean up, or leave the rest of the stack in place.**

- If `<above>` is **empty** (the whole stack merged): record `MERGED_PR_NUMBER` (`<pr-number>`), `MERGED_PR_NUMBERS` (the PR numbers of every entry in `<range>`, bottom first, comma-separated), `MERGED_PR_TITLE`, and `MERGE_METHOD: squash` as in Step 6, then execute `/merged`. Afterwards tell the user: "Local branches of the lower stack PRs may remain; run `/clean-the-desk` to remove them."
- If `<above>` is **not empty**: do **not** run `/merged` — the worktree still holds the open branches above. Print: "Merged up to #`<pr-number>`. `<m>` PRs remain open above it and now need rebasing onto main: run `/sync-pr` from any of their branches." Stop.

## Step 3 — Check sync status and sync if needed

Inspect `<mergeStateStatus>` from Step 2 and handle each value as follows:

- **`BEHIND` or `DIRTY`:** The branch needs to be rebased onto main before merging.
  Print: "Branch is behind main. Running /sync-pr to rebase."
  Inline-execute the `/sync-pr` protocol within the current session — do not spawn a
  separate slash command session, as inline execution preserves session context and
  keeps error handling within `/merge-pr`'s flow.
  If `/sync-pr` fails (rebase conflict it cannot resolve, force-push failure, or any other
  error), abort `/merge-pr` with the error reported by `/sync-pr`. Do not proceed.
  After `/sync-pr` succeeds, re-run: `gh pr view --json mergeStateStatus` to refresh
  the status. If the result is still not one of `CLEAN`, `UNSTABLE`, or `HAS_HOOKS`,
  abort with: "Branch is still not in a mergeable state after sync (status:
  `<mergeStateStatus>`). Investigate manually."

- **`DRAFT`:** Abort immediately. Tell the user: "This PR is a draft and cannot be merged.
  Mark it as ready for review first."

- **`BLOCKED`:** Abort immediately. Tell the user: "PR is blocked by branch protection rules
  (status: BLOCKED). Resolve the blocking conditions and try again."

- **`UNKNOWN` or any unrecognised value:** Warn but continue. Tell the user: "Merge state
  status is `<mergeStateStatus>` — proceeding with caution."

- **`CLEAN`, `UNSTABLE`, or `HAS_HOOKS`:** Proceed to Step 4. All three are mergeable
  states. `UNSTABLE` means some non-required checks are failing but the PR is still
  mergeable. `HAS_HOOKS` means the PR is mergeable with passing commit status and
  pre-receive hooks configured (GitHub Enterprise). Both are semantically equivalent to
  `CLEAN` for merge-readiness purposes.

## Step 4 — Wait for required CI checks to pass

Run: `gh pr checks <pr-number> --watch --fail-fast --required`

This command blocks until all required checks complete. `--fail-fast` exits as soon as any
required check fails to avoid unnecessary wait time. `--required` restricts watching to
required checks only — this is intentional, because `UNSTABLE` (non-required checks failing)
is treated as a proceed state in Step 3, so non-required check failures must not cause an
abort here.

Interpret the exit code:

- **Exit 0:** All required checks passed. Print: "All required CI checks passed." Proceed
  to Step 5.

- **Exit 1 (check failure):** At least one required check failed. Run:
  `gh pr checks <pr-number> --required --json name,state,bucket`
  Filter the result for entries where `bucket` is `fail`. Print each failed check's name
  and state. Abort with: "Required CI checks failed. Fix the failing checks and run
  `/merge-pr` again."

- **Exit 8 (watch interrupted or checks still pending):** Abort with: "CI check watch was
  interrupted or checks are still pending. Run `/merge-pr` again to resume watching."

- **Any other non-zero exit:** Abort with: "Unexpected error while checking CI status
  (exit code: `<code>`). Run `gh pr checks` manually to investigate."

## Step 5 — Squash-merge the PR [write operation — delegate to Bitsmith when DM is orchestrating]

Run: `gh pr merge <pr-number> --squash --delete-branch`

`--delete-branch` deletes the remote branch after merge. The local branch and worktree are
cleaned up by `/merged` in Step 6.

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

Interpret the result:

- **Exit 0 (success):** Print: "PR #`<pr-number>` squash-merged successfully." Proceed to
  Step 6.

- **Non-zero exit (failure):** Report the full error output to the user. Common failure
  modes include:
  - "Pull request is not mergeable" — branch protection or required reviews not met.
  - "GraphQL: ... was not merged" — merge conflict detected server-side.
  Abort with: "Merge failed. Resolve the issue above and run `/merge-pr` again."
  Do not proceed to Step 6.

## Step 6 — Chain into /merged cleanup

Print: "Merge complete. Proceeding to post-merge cleanup (/merged)."

**Worktree context propagation:** If `WORKTREE_PATH` and `WORKTREE_BRANCH` are both present
in the current session context (i.e., this `/merge-pr` invocation is running inside a
worktree session), both values are already available to `/merged`, which allows it to take
its Step 0 shortcut (session-context path) instead of running the full discovery flow
(Steps 1–5 of `/merged`). If no worktree session context is available (e.g., bare branch
checkout without a worktree), do not synthesize these values — let `/merged` run its normal
discovery flow.

**PR metadata propagation for Template D:** Before executing `/merged`, record the following
values in session memory so that `/merged` can populate Template D's conditional fields:
- `MERGED_PR_NUMBER` — the PR number from Step 2
- `MERGED_PR_TITLE` — the PR title from Step 2
- `MERGE_METHOD: squash`

The stacked flow also records `MERGED_PR_NUMBERS` (see S6). The unstacked path does not set it; consumers treat its absence as the single `MERGED_PR_NUMBER`.

When `/merged` runs, it checks for `MERGED_PR_NUMBER` in session memory. If present, it
includes the `PR` and `Merge method` lines in Template D using these values. If absent
(standalone `/merged` run), those lines are omitted entirely.

Execute `/merged`. The `/merged` command handles: worktree removal, local branch deletion,
checkout of main, pull latest, and session plan file cleanup. No additional cleanup is needed
in this command.

If `/merged` encounters errors, its own error handling will report them. Do not wrap
`/merged` in additional error handling — let its protocol govern its own abort conditions.
