---
description: Validate a GitHub issue's claims against the codebase, then implement it in a new worktree and stop at a commit. Runs in the default Claude agent only — not under the Dungeon Master — with no planning or plan-review phases. Requires the gh CLI to be installed and authenticated.
argument-hint: "<issue-number-or-url>"
---

$ARGUMENTS

Treat `$ARGUMENTS` as a GitHub issue reference: a bare issue number or a `https://github.com/<owner>/<repo>/issues/<n>` URL for the repository of the current checkout.

## Step 0 — Check the session

This command needs the Skill, Edit, Write, and EnterWorktree tools. If you are running as the Dungeon Master agent, or any of those tools is unavailable, stop and tell the user: "`/implement-issue` runs in a Default Claude session; start one (not the Dungeon Master) and run it again. Under the Dungeon Master, use `/feature-issue` or `/bug-issue`." Make no changes.

If the session is already inside a worktree, `EnterWorktree` cannot create another one. Stop and tell the user to run the command from the main checkout, or to leave the current worktree themselves. Do not remove a worktree to make room.

## Step 1 — Validate

Invoke the `validate-issue` skill with `$ARGUMENTS`. It runs the argument guards, fetches the issue with `gh`, and returns a verdict (`valid`, `stale`, `incorrect`, or `needs-decision`) with evidence. Show its report to the user unchanged. If the skill asks for a missing or malformed reference, pass the user's answer back to it. If its guards stop (issue from a different repository, no usable `origin`, or `gh` failure), relay that and stop.

Do not create a worktree, branch, or any file before the verdict is known.

## Step 2 — Act on the verdict

### `stale`

Stop. Say what the report found (closed, or already fixed) and make no changes.

### `incorrect`

Show the discrepancies and ask: "Proceed with the corrected facts, or stop?" Wait for the answer.

- **Stop:** make no changes.
- **Proceed:** treat each discrepancy as a decision, with the corrected fact (the "actual" part of each Fact-check line) as the spec. Also ask any decision questions the report lists, as in `needs-decision` step 1. Then follow `needs-decision` from step 4, where the comment lists each corrected fact instead of options chosen. If the corrected facts mean the issue no longer describes the work, stop instead.

### `needs-decision`

1. Ask the user the decision questions from the report as one numbered list, and wait for the answers. Do not guess an answer.
2. If the user declines to decide or says to abort, stop. Make no changes and post nothing.
3. If the answers show the issue no longer describes the work, stop and say so. Make no changes.
4. Otherwise, **suggest** recording the decisions on the issue: draft a short comment that states each decision and the option chosen, show the draft, and ask whether to post it. Post only after an explicit yes. Write the approved text with the Write tool to a session-unique file, `~/.ai-tpk/issue-comments/<owner>-<repo>-<number>-<timestamp>.md` (`<owner>` and `<repo>` come from the issue's `url`; take the timestamp from `date +%Y%m%d-%H%M%S`; never reuse a fixed name). Then run a single-line command with the issue's `url` from the validation fetch, so the comment goes to the repository the issue belongs to:

   ```
   gh issue comment <issue-url> --body-file <that-file-path>
   ```

   This writes to a shared system; the approval covers only that comment. If the user declines the comment, skip it and continue.
5. Continue to the `valid` path with the decisions as part of the spec.

### `valid`

1. **Check the approach.** This needs no worktree. If the work needs several dependent steps, or has more than one viable approach that the issue and the decisions don't settle, stop and recommend `/feature-issue <issue>` (which needs a Dungeon Master session) or `/wayblade` (which takes a free-text contract and does not fetch issues, so pass it the issue URL and the decisions) instead of improvising a plan. Make no changes.
2. **Enter a worktree.** Run `git worktree list` and `git branch --list`, and look for an existing worktree at `.claude/worktrees/issue-<number>` or a branch named `worktree-issue-<number>` (the branch `EnterWorktree` creates for the name `issue-<number>`) or `issue-<number>`. If one exists, stop and ask the user whether to resume it (switch into it with `EnterWorktree` and its `path`; if that is refused, give the user the worktree path and stop) or create `issue-<number>-2` (then `-3`, and so on). If `git worktree list` marks the existing worktree `locked`, warn that another session is probably using it and recommend the new name. Otherwise use `EnterWorktree` with the name `issue-<number>`. Do not implement on a plain branch or in the main checkout.
3. **Confirm the base.** `EnterWorktree` may branch from `origin/<default-branch>`, which can differ from the checkout the validation ran against. Compare `git rev-parse --short HEAD` in the worktree with the SHA in the validation report's "Checked against" line. If they differ, tell the user and re-run the `validate-issue` skill inside the worktree before implementing. Act on the new verdict as in Step 2, carrying forward the decisions already made and asking only new questions. On `valid`, or once the decision steps finish, continue at step 4 here; do not repeat steps 1 and 2. If the new verdict stops the work, report the worktree path so the user can remove it.
4. **Establish the cause (bugs).** If the issue is a bug and neither the issue nor the validation establishes its root cause, use the `investigation` skill before editing.
5. **Implement directly.** Use the `implementation-discipline` skill: make the minimal change the issue asks for, match the surrounding code, and keep to the decisions made above. There is no separate plan or plan-review phase.
6. **Verify.** Run the lint, format, and test commands the repo uses. If the repo doesn't declare them, say so and verify what you can by reading. Report each result. Fix failures your change caused. Note failures that exist without your change and do not fix them. If a failure caused by your change cannot be fixed, stop and ask the user before committing.
7. **Commit.** Use the `commit-message-guide` skill. Reference the issue with a `Refs #<number>` footer.
8. **Stop.** Do not push, open a PR, or run `validate-before-pr` or `open-pull-request`. Report the worktree path, branch name, base SHA, commit SHA, and verification results. Name the next steps: `/review-changes` (nothing has reviewed this change yet), then `validate-before-pr` and `open-pull-request`, whose PR body should carry `Closes #<number>`.

## Rules

- Make no changes before the validation verdict is known.
- Stop at the worktree commit. Pushing and PR creation are separate steps the user starts.
- Anything that writes to a shared system (issue comments, labels, PRs) needs an explicit approval for that action.
