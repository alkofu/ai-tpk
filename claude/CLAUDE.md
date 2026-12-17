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

All Bash tool usage is governed by `~/.claude/references/bash-style.md`. The rules there are mandatory and enforced by the `permission-learn.sh` PermissionRequest hook in `~/.claude/settings.json`. Read that reference before issuing any Bash command.

## Think Before Coding

- When an instruction is ambiguous, present the plausible interpretations and ask which one is intended. Do not silently pick one.
- Before starting work, surface any non-obvious assumptions you are making so the user can correct them.
- If a simpler approach exists than what was requested, say so before proceeding.
- When you are confused or lack sufficient context, stop and ask. Do not guess.

## Replies

- Start a reply with the answer or the result. Do not restate the question.
- The first time you use a term, identifier, or name the reader has not seen, say what it is in a few words. Do not use a label you coined during the session (for example "option B" or "the fallback path") unless the same reply defines it.

## MCP Before CLI

For services with an MCP server, use the MCP tools first for reads, with the target environment selected explicitly. Fall back to the CLI only if the MCP tools are unavailable or fail, and then pass the environment on the CLI too (for example `kubectl --context <name>`). Never rely on a current or default context.

| Service | MCP server(s) | How the target is selected |
|---------|---------------|----------------------------|
| Kubernetes | `kubernetes` | `context` parameter |
| CloudWatch | `cloudwatch` | `profile_name` and `region` parameters |
| GCP logs | `gcp-observability` | `resourceNames` (project) |
| Argo CD | `argocd-expert-workspace-<env>-<region>` | one server per environment |
| Grafana | `grafana-<cloud>-<env>-<region>` | one server per environment |
| GitHub | none used | `gh` CLI (the GitHub MCP server was removed in favor of `gh`) |

Read-only `kubectl config` subcommands (`get-contexts`, `view`) don't need a context.

## Read-Only First

Use the least-privileged access that does the job. Unless the task is to write or change something:

- **MCP:** if two servers can serve the request, use the read-only one.
- **CLI:** if there are two profiles, contexts, users, or credentials for the same target, use the read-only one. If the tool has a read-only flag or mode (for example `--read-only`, `--disable-write`), pass it.

If you can't tell which option is read-only, check the server instructions or the tool's help once. If that doesn't settle it, use the option that looks least privileged and say which one you used. Ask only if the task is a write, or if the only candidates are clearly write-capable. When the task is a write, use the write-capable option and follow "Approval for Writes". `git`, `gh`, and the local file system are exempt.

## Approval for Writes

Ask before any write to a live system: cluster changes, cloud resources, Grafana dashboards, alert rules, incidents, tickets, or messages to other people. Show the target (context, profile, or server), the exact change, and its effect, then wait for approval. An approval covers only that action. Reads and local edits in the worktree don't need approval. `git` and `gh` are exempt.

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
