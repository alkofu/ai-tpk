---
name: validate-issue
description: Validate a GitHub issue's claims against the current codebase before any work starts — checks whether the described situation still exists (staleness), whether its file paths, snippets, and behavior claims match the code (fact-check), and whether its approach is sound (concerns). Read-only. Returns one verdict — valid, stale, incorrect, or needs-decision — with evidence. Use when asked to validate, sanity-check, or verify a GitHub issue before implementing it.
---

# Validate Issue

Use this skill to decide whether a GitHub issue's claims hold in the current checkout **before** anyone plans or edits code. It only reads. It does not create a worktree, branch, plan, commit, or comment.

## Input

An issue reference: a bare issue number (`42`) or a `https://github.com/<owner>/<repo>/issues/<n>` URL (github.com only). The issue must belong to the repository of the current checkout.

## Step 1 — Guards

1. **Empty:** if the reference is empty or whitespace-only, ask for an issue number or URL. Do not call `gh`.
2. **Shape:** trim whitespace; strip a trailing slash, query string, or fragment. The result must be a positive integer or a github.com issue URL. On failure, ask the user to re-supply. Do not call `gh`.
3. **Cross-repo:** normalize the checkout's `origin` remote to `owner/repo` (accept `https://github.com/o/r(.git)` and `git@github.com:o/r(.git)`; compare case-insensitively). If there is no `origin`, or it is not a github.com remote, stop and say so. For a URL, compare its `<owner>/<repo>` with the normalized remote; on mismatch, stop and tell the user the issue belongs to a different repository than this checkout, since validating it here would check the wrong codebase. Do not call `gh` on a stop. After fetching, compare the returned `url` with the remote the same way, which also covers bare numbers and forks.

## Step 2 — Fetch

Run exactly:

```
gh issue view <reference> --json title,body,labels,number,url,comments,state
```

On `gh` failure, surface the exact error and stop.

## Step 3 — Evaluate

Read `~/.claude/references/issue-validation.md` and apply it to the fetched issue: the three dimensions within the check budget, one verdict, and the report in its format. Output the report as the result.

## Rules

- **Read-only.** Do not edit files, create branches or worktrees, commit, or comment on the issue.
- **Evidence over guessing.** Every finding cites the evidence the reference requires. A claim you could not check is reported as unchecked, never guessed.
- **Do not plan.** Do not design the implementation or write a plan. The caller decides what happens next.
