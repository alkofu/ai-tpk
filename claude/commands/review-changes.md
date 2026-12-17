---
description: Review changes with Ruinor and the relevant specialists — a PR, a branch's open PR, the current branch's PR, or the committed branch diff (review-only; no comments are posted)
---

You are running the local review pipeline against a set of changes. Follow every step below in order.
All Bash commands must follow `~/.claude/references/bash-style.md`.

**Conventions:**
- This command does NOT post anything to GitHub. Findings stay local.
- **Cross-repo scope:** only the current repository is supported.
- **Run directly:** this session runs all `gh` and `git` calls and the two helper scripts itself. Do not delegate them to Bitsmith.
- **Review scratch space:** a PR review runs in an ephemeral temp worktree. Cleanup force-removes it at the end, regardless of dirty state. Do not edit files there expecting changes to persist.

## Step 1 — Parse `$ARGUMENTS` (single pass)

Split `$ARGUMENTS` into whitespace-separated tokens. This is the only place `$ARGUMENTS` is parsed.

**Flags:** any token beginning with `--` is a flag. The canonical set is:
- `--security` → force Riskmancer
- `--perf` → force Windwarden
- `--complexity` → force Knotcutter
- `--facts` → force Truthhammer
- `--all` → force all four specialists

Any other `--` token is an error: surface "unknown flag" with this list, then abort.

**Target:** the first non-flag token, if any, names what to review.
- A positive integer is a PR number.
- A token starting with `http` is a PR URL. Extract the integer from its `/pull/<number>` segment.
- If a URL has no `/pull/<number>` segment, abort with a message saying the URL is not a PR URL.
- Any other token is a branch name.
- If there is more than one non-flag token, abort with "too many positional arguments".
- If there is no target token, Step 2 resolves one from the current branch.

Capture `<flag-specialists>` (the forced specialist set, with `--all` expanded).

## Step 2 — Resolve the target

**2a. PR number or URL given:** `<mode>` = `pr`, `<pr-number>` = the parsed value. Go to Step 3.

**2b. Branch name given:** find the branch's open PR.

```
gh pr list --head <branch> --state open --json number
```

- Surface stderr verbatim and abort on a non-zero exit.
- No results: stop with "Branch `<branch>` has no open PR. Check it out and run `/review-changes` with no argument to review its committed diff." Do not fall back to branch mode, because branch mode reviews the checkout, not the named branch.
- Multiple results: list the PR numbers and ask "Which PR should be reviewed? (enter a number)". Abort unless the answer is one of those numbers.
- Exactly one result: `<mode>` = `pr` with `<pr-number>` from the output. Tell the user: "Reviewing PR #`<pr-number>` for branch `<branch>`." Go to Step 3.

**2c. No target given:** determine the current branch and whether it has a PR.

```
gh pr view --json number
```

- If this succeeds, `<mode>` = `pr` with `<pr-number>` from the output. Tell the user: "Reviewing PR #`<pr-number>` for the current branch." Go to Step 3.
- If it fails because no PR exists for the branch, `<mode>` = `branch`. Go to Step 2d.
- Any other failure: surface the stderr verbatim and abort.

**2d. Branch mode (no PR):**

1. Get the default branch name with `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`. Capture it as `<default-branch>`.
2. Fetch it with `git fetch origin <default-branch>`. The base for the rest of this mode is `origin/<default-branch>`, because a stale local branch would pull already-merged commits into the review.
3. Get the current branch with `git branch --show-current`. Capture it as `<current-branch>`.
4. Check the working tree with `git status --porcelain`. If the output is non-empty, ask: "The working tree has uncommitted changes. Ruinor reads the current contents of each changed file, so uncommitted edits to those files are reviewed, and files that exist only as uncommitted edits are skipped. Proceed? (yes/no)" Abort unless the answer is `yes`.
5. Get the changed files, excluding deletions, with `git diff --name-only --diff-filter=d origin/<default-branch>...HEAD`.
6. If the list is empty, print "No committed changes against `origin/<default-branch>` — nothing to review." and stop.
7. Capture `<changed-files-relative>` (the list) and `<changed-files-absolute>` (each path prefixed with the repository root from `git rev-parse --show-toplevel`). Branch mode uses the current checkout directly, so it creates no temp worktree and has no cleanup step.

## Step 3 — PR mode only: validate the PR and capture metadata [read-only]

```
gh pr view <pr-number> --json number,title,state,headRefName,baseRefName,url,body
```

On non-zero exit, surface stderr verbatim and abort. Capture `<pr-title>`, `<pr-state>`, `<pr-url>`, `<pr-body>`.

If `<pr-state>` is `MERGED` or `CLOSED`, warn: "PR #`<pr-number>` is `<pr-state>`. The review reflects the PR's HEAD as last pushed, which may not match the base branch anymore." Ask "Proceed anyway? (yes/no)" and abort on anything other than `yes`.

## Step 4 — PR mode only: set up the temp worktree

```
~/.claude/scripts/pr-review-setup.sh <pr-number>
```

The script creates a session-namespaced temp worktree and fetches the PR head into it. Do NOT overwrite `WORKTREE_PATH` or `WORKTREE_BRANCH` in conversation memory; those belong to the enclosing session worktree.

Exit codes: 0 = success, 1 = git or safety error, 2 = arg error. On non-zero exit, surface stderr verbatim and abort. If the script fails, do not run Step 7; the script cleans up after itself.

From its JSON output, capture `<temp-branch>`, `<temp-worktree-path>`, `<repo-root>`, `<changed-files-relative>`, and `<changed-files-absolute>`.

If `<changed-files-relative>` is empty:
1. Print "PR #`<pr-number>` has no file changes — nothing to review."
2. Run Step 7 (cleanup), then print the summary with "Files reviewed: (none)", "Ruinor and specialists: not invoked", "Aggregate verdict: ACCEPT", and stop. Skip Steps 5 and 6.

## Step 5 — Invoke Ruinor (mandatory baseline)

Delegate to Ruinor with:
- **(a) File paths:** `<changed-files-absolute>`. In branch mode these point into the current checkout; in PR mode into the temp worktree. Ruinor receives no `WORKING_DIRECTORY` block.
- **(b) Context:** in PR mode, `PR #<pr-number> — <pr-title> — <pr-url>`; in branch mode, `Branch <current-branch> against origin/<default-branch> (committed changes)`. In both, state that this is a diff review, not a plan review.
- **(c) Constitution:** if `.claude/constitution.md` exists at the root of the current checkout (`git rev-parse --show-toplevel`), the request must contain it exactly once, in the format defined in `~/.claude/references/constitution-block-format.md`.
  - If this session already adds that block to every Ruinor delegation (the Dungeon Master does), add nothing.
  - Otherwise, read the file and add the block yourself.
  - If the file does not exist, add no block.
  - Never read the constitution from the temp worktree: it holds the PR's version, not the invoking repo's.

Capture Ruinor's verdict, full findings body, and its "Specialist Review Recommended" field.

## Step 6 — Invoke specialists

**Selection** — union of three sets, each applied as follows:
1. `<flag-specialists>` from Step 1, honored unconditionally.
2. The specialists named in Ruinor's "Specialist Review Recommended" field.
3. Keyword fallback, applied only if sets 1 and 2 are both empty. Use the PR title and body (PR mode) and the changed file paths. Match them against the keyword list in `~/.claude/references/specialist-triggering.md` and select each specialist whose keywords appear.

Ruinor is always invoked; the Step 1 flags never skip it.

If the union is empty, skip this step. Otherwise, invoke each selected specialist in parallel, passing the same file paths and context as Ruinor. Capture each verdict and full findings body.

## Step 7 — Cleanup (PR mode only)

```
~/.claude/scripts/pr-review-cleanup.sh <temp-worktree-path> <repo-root> <temp-branch>
```

Runs unconditionally in PR mode, on success and on review failure paths, before the summary. Branch mode has nothing to clean up.

## Step 8 — Consolidated summary

Print the review inline. Do not delegate further or trigger a revise loop. The summary is the outcome.

**Header:**
- PR mode: `PR #<pr-number> — <pr-title>` and `<pr-url>`.
- Branch mode: `Branch <current-branch> against origin/<default-branch> (committed changes)`.

**Files reviewed:** list every path from `<changed-files-relative>`.

**Ruinor's verdict and findings:** print Ruinor's full response body, not a summary.

**Specialist verdicts and findings:** for each specialist invoked, print its full response body. If none were invoked, write "No specialists invoked."

**Aggregate verdict**, first matching rule wins:
1. **REJECT**: any reviewer issued REJECT.
2. **REVISE**: any reviewer issued REVISE with CRITICAL, MAJOR, or HIGH findings. Truthhammer CRITICAL and HIGH count; MEDIUM and LOW do not. A REVISE with only MINOR findings becomes ACCEPT-WITH-RESERVATIONS.
3. **ACCEPT-WITH-RESERVATIONS**: any reviewer issued ACCEPT-WITH-RESERVATIONS.
4. **ACCEPT**: all reviewers issued ACCEPT.

**Footer:** "Review complete. Nothing was posted to GitHub."
