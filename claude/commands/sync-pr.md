---
description: Rebase the current PR branch onto main (or cascade-rebase its gh stack) and force-push to keep the PR up to date
---

You are rebasing the current PR branch onto the latest `main` and force-pushing to keep the PR
in sync. When the branch belongs to a `gh stack`, the whole stack is cascade-rebased and pushed
instead (Step 5S). Follow every step below in order. All Bash commands must follow
`~/.claude/references/bash-style.md`.

**Note for DM:** Steps that perform write operations (file edits, destructive git commands) are
marked below. When DM is orchestrating, delegate them to Bitsmith per the DM delegation policy.
Otherwise, execute them directly, one command per Bash call.

## Step 1 — Run preflight checks

Run: `bash ~/.claude/scripts/git-preflight.sh sync-pr` (with `{WORKING_DIRECTORY}` appended as the second argument when the worktree context block is present in the session; omit the second argument when running outside a worktree session).

The second argument scopes the script's git branch detection to the worktree, ensuring the correct PR branch is detected. Omit it outside a worktree session — the script falls back to the shell's CWD.

This script verifies GitHub authentication, detects the current branch, and guards against
protected branches (`main`, `master`, `develop`). On success it prints the detected branch
name to stdout.

If the script exits non-zero, propagate its stderr message to the user verbatim and abort.
Do not proceed.

On success, capture the printed branch name as `<branch>` for use in later steps.

## Step 2 — Check for an open PR

Run: `gh pr list --head <branch> --state open --json number,title --limit 1`

If the JSON array is empty, warn the user: "No open PR found for branch `<branch>`." Then ask:
"Do you want to continue anyway? (yes/no)"

If the user answers anything other than `yes`, abort without making any changes.

If a PR is found, print its number and title as confirmation before continuing.

## Step 3 — Fetch remote refs

Run: `git fetch origin`

This updates remote-tracking refs without modifying the working tree.

## Step 4 — Guard against a dirty working tree

Run: `git status --porcelain`

If the output is non-empty, abort immediately and tell the user: "Working tree is dirty. Commit
or stash your changes before syncing."

## Step 4.5 — Detect a gh stack

If `gh stack` is not installed (`gh stack --help` exits non-zero), treat the branch as unstacked and go to Step 5.

Otherwise run: `gh stack view --json | jq -r '.branches[].name'`

- If the command exits non-zero (no stack tracked for this branch) or `<branch>` is not in the output → the branch is unstacked. Go to Step 5.
- If `<branch>` is listed → the branch is stacked. Print "Branch `<branch>` is in a gh stack; syncing the whole stack." and go to Step 5S. **Do not run Step 5 on a stacked branch:** `git rebase refs/remotes/origin/main` would replay the lower branches' commits onto `main` as copies, detaching this branch from its parent and breaking the stack.

## Step 5S — Cascade-rebase and push the stack [write operation — delegate to Bitsmith when DM is orchestrating]

Run Steps 5S.1 through 5S.3 as a single atomic task, under the same rules as Step 5: when DM is orchestrating, delegate the whole task to Bitsmith, and the executor must not report success until 5S.3 has verified every pushed branch. If any sub-step aborts, the whole task aborts and the executor reports the abort cause.

`gh stack sync` is deliberately not used here: when the local and GitHub stacks have diverged it prompts interactively, and in a non-interactive session it aborts without a clear resolution point.

**Step 5S.1** — Run: `gh stack rebase`

This fetches the remote, rebases the bottom branch onto the trunk, and rebases each higher branch onto its updated parent.

- Exit **zero** → proceed to Step 5S.2.
- Exit **non-zero** because of conflicts → resolve them with the procedure in `~/.claude/references/conflict-resolution-rebase.md`, with two substitutions: wherever the reference runs `GIT_EDITOR=true git rebase --continue`, run `GIT_EDITOR=true gh stack rebase --continue`; wherever it runs `git rebase --abort`, run `gh stack rebase --abort` (which restores every branch in the stack). If the reference reaches its empty-commit `git rebase --skip` case, run `gh stack rebase --abort` instead and report: "Stack rebase hit a commit that became empty. Resolve it manually with `gh stack rebase`, then rerun `/sync-pr`." Repeat until `gh stack rebase --continue` exits zero, then proceed to Step 5S.2.
- Exit **non-zero** for any other reason (e.g., GitHub changed the stack's base branch and `gh stack rebase` asks to confirm `--accept-base-change`) → abort and show the user its output verbatim. Do not pass `--accept-base-change` without the user's explicit approval.

**Step 5S.2** — Run: `gh stack push`

This pushes every active branch atomically with per-branch `--force-with-lease`. If it fails, abort and report: "Stack push failed. The remote has changes not present locally. Run `git fetch origin` and retry `/sync-pr`." Do not report success.

**Step 5S.3** — Verify every branch. Run: `gh stack view --json | jq -r '.branches[] | select(.isMerged | not) | .name'`. For each listed `<name>`, run `git rev-parse <name>` and `git rev-parse origin/<name>` as separate Bash calls. If every pair matches, report success. If any differ, abort and report: "Push reported success but `origin/<name>` does not match local `<name>`. Do not retry — investigate manually."

After the executor reports success, print: "Stack rebased on `main` and force-pushed (`<n>` branches). PRs are up to date." Then go to Step 6.

## Step 5 — Rebase onto refs/remotes/origin/main and force-push [write operation — delegate to Bitsmith when DM is orchestrating]

Run Steps 5.1 through 5.3 as a single atomic task; when DM is orchestrating, delegate the whole task to Bitsmith. The executor (Bitsmith when delegated, otherwise the session itself) runs the rebase, inline-executes `/resolve-conflicts` if conflicts occur, and then runs the force-push. **The executor must not report success until the force-push has completed and `origin/<branch>` points at the new local HEAD.** If any sub-step aborts, the whole task aborts — the executor reports the specific abort cause (rebase-abort, resolve-conflicts-abort, or push-failure) so the correct message can be surfaced to the user.

(`refs/remotes/origin/main` is used instead of the `origin/main` shorthand to avoid resolution ambiguity when a local branch named `main` exists.)

(When DM is orchestrating, delegate this to Bitsmith — DM must not execute write operations directly.)

**Completion contract for Step 5:** Success is defined as `git rev-parse origin/<branch>` equalling `git rev-parse HEAD` after the push completes. The executor must not treat `git rebase`'s `Successfully rebased and updated refs/heads/<branch>` message as task completion — that message signals only that sub-step 5.1 completed. The task is complete only when sub-step 5.3 has verified the remote is at the new HEAD. Any intermediate sub-step completion is not a completion signal for the delegated task.

**Step 5.1** — Run: `git rebase refs/remotes/origin/main`

- If the rebase exits with **zero** → proceed directly to Step 5.3.
- If the rebase exits **non-zero** → continue to Step 5.2.

**Step 5.2** — Inline-execute the `/resolve-conflicts` protocol within the current session.
Do not spawn a separate slash command session — inline execution preserves session context
and keeps error handling within `/sync-pr`'s flow.
(This follows the same inline-execution pattern used in `/merge-pr` Step 3, which
inline-executes `/sync-pr`.)

If `/resolve-conflicts` aborts (any abort condition within its protocol), `/sync-pr` also
aborts — propagate the error message to the user without modification. Do not proceed to
Step 5.3.

If `/resolve-conflicts` completes successfully, proceed to Step 5.3.

**Step 5.3** — Force-push and confirm remote is updated.

Run: `git push --force-with-lease origin <branch>`

If the push fails (e.g., lease rejected because the remote has new commits), abort the whole task and report: "Force-push failed. The remote has changes not present locally. Run `git fetch origin` and retry `/sync-pr`." Do not report success.

If the push succeeds, verify remote is at the new HEAD by running: `git rev-parse origin/<branch>` and `git rev-parse HEAD` (as two separate Bash calls per `~/.claude/references/bash-style.md`). If the two SHAs match, report success. If they differ, abort and report: "Push reported success but `origin/<branch>` does not match local HEAD. Do not retry — investigate manually."

After the executor reports success, print to the user: "Branch `<branch>` rebased on `main` and force-pushed. PR is up to date."

## Step 6 — Keep the PR title and description current

Apply the `open-pull-request` skill's "Keeping the PR current" section to `<PR_NUM>`: compare the PR's title and body against the commits and diff now on the branch, and if either no longer honestly describes the PR, update it with `gh pr edit <PR_NUM> --title "..." --body-file -` (body on stdin via heredoc). The `<PR_NUM>` is the same PR number printed in Step 2 ("If a PR is found, print its number and title as confirmation before continuing"), so you already have it from earlier in this `/sync-pr` run. If both still fit, report "PR title and description still accurate." and change nothing.

After Step 5S, apply the same check to every open PR in the stack (`gh stack view --json | jq -r '.branches[] | select(.isMerged | not) | .pr.number // empty'`), not just `<PR_NUM>`: a cascade rebase can change any PR above the branch that moved, and each PR's base is the branch below it.

If you are continuing this work through the DM pipeline (Pathfinder → Bitsmith → Ruinor → Quill → Phase 5), Phase 5e.1 will refresh the PR description automatically using the `open-pull-request` skill's body format. Manual `gh pr edit` is mainly relevant when running `/sync-pr` standalone outside a DM pipeline run (for example, after a manual rebase to pick up a fresh `main`).

**The DM pipeline's Phase 5e.1 description is authoritative — it will overwrite any manual `gh pr edit --body` changes you make.** If you need a manual edit to persist, make it after the next full DM pipeline run completes, not before.
