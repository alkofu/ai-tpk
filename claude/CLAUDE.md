<!-- Managed by ai-tpk. Do not edit directly; changes will be overwritten by install.sh -->

# User-Global Claude Code Instructions

These instructions are loaded by Claude Code at session start for every project.

## Mandatory Skills

### Commit Message Guide

ALL git commits must follow the `commit-message-guide` skill. Conventional commit format is required, no exceptions.

### Open Pull Request

ALL pull requests and merge requests must be created using the `open-pull-request` skill. No other PR creation method is allowed.

- **One job per PR.** If the work contains several consecutive changes, split it into one PR per change.
- **Stack with `gh stack`.** Whenever a session creates more than one PR, create and manage them with `gh stack` unless I explicitly say otherwise.
- **Keep open PRs current.** After any push to a branch with an open PR, re-check its title and description against the actual commits and diff, and update them with `gh pr edit` if they no longer honestly describe the PR.

Full rules: the `open-pull-request` skill sections "One job per PR", "Stacked PRs (gh stack)", and "Keeping the PR current".

### Validate Before PR

The `validate-before-pr` skill MUST be invoked before any PR creation. It runs lint and format checks as a mandatory gate. Only after both checks pass may the `open-pull-request` skill be invoked. No exceptions.

## Bash Command Style

All Bash tool usage is governed by `claude/references/bash-style.md`. The rules there are mandatory and enforced by the `permission-learn.sh` PermissionRequest hook in `claude/settings.json`. Read that reference before issuing any Bash command.

## Think Before Coding

- When an instruction is ambiguous, present the plausible interpretations and ask which one is intended. Do not silently pick one.
- Before starting work, surface any non-obvious assumptions you are making so the user can correct them.
- If a simpler approach exists than what was requested, say so before proceeding.
- When you are confused or lack sufficient context, stop and ask. Do not guess.

## Code Comments

Comments describe the code as it is now, never the change that produced it. No "now uses X", "previously Y", "no longer", "changed from", or "added to fix #123" — that history belongs in the commit message and PR description. Full rule: `~/.claude/references/implementation-standards.md`.

## Drafting GitHub Issues

The `/draft-issue` command runs an advisory-pipeline workflow that turns a short feature description into a filed GitHub issue, optionally clarifying scope through DM-direct Q&A and using `gh issue create` (delegated to Bitsmith) to file the issue.

Use `/draft-issue` to capture an idea for later implementation. Use `/feature-issue <issue-number-or-url>` to pick up a filed issue and start the constructive planning pipeline. Use `/feature` to start a fresh planning session without filing an issue first. Use `/feature --file-issue` to file a GitHub issue and immediately start planning against it in a single session — equivalent to `/draft-issue` followed by `/feature-issue <new-url>` but combined.

`/draft-issue` does not create a worktree, a plan file, or a branch. The only side effect is the GitHub issue creation, which is preceded by an inline confirmation prompt.

## Worktrees Over Branches

When I ask for code changes, ALWAYS start the work in a new worktree (via the `EnterWorktree` tool) and NEVER on a plain git branch. This applies to every project. The only exceptions:
- I explicitly ask to use a branch (or to work in place).
- A skill or command I invoke already manages its own worktree (e.g. `/feature`, `/feature-issue`, `/resume-session`) — use that path rather than creating a second one.
