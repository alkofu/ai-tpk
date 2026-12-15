# Worktree Protocol — Shared Reference

This file defines the shared rules for how agents interpret and apply the `WORKING_DIRECTORY:` context block. All agents that receive this block must follow these rules. Role-specific additions are defined per-agent.

## Agent Activation Rule

When a delegation prompt contains a `WORKING_DIRECTORY:` context line, agents must read this file immediately and apply its rules for the remainder of the task. Agent-specific worktree rules are defined inline in each agent's definition.

## The WORKING_DIRECTORY Context Block

When the Dungeon Master activates a session worktree, it prepends the following block to delegation prompts. The canonical format for this block is defined in the `### Canonical Worktree Context Block Template` subsection below.

### Canonical Worktree Context Block Template

This is the canonical template referenced by every consumer-side delegation prompt. When a delegation prompt includes a Worktree Context Block, the four lines below define the required format:

```
WORKING_DIRECTORY: /absolute/path/to/.worktrees/dm-slug
WORKTREE_BRANCH: feat/feature-name
REPO_SLUG: {repo-name}
All file operations and Bash commands must use this directory as the working root.
```

Bitsmith delegations may include an additional `SKIP_TREE_AUDIT: true` line outside this canonical block — see `~/.claude/agents/bitsmith.md` § Working-Tree Audit for the audit semantics and `~/.claude/agents/dungeonmaster.md` § SKIP_TREE_AUDIT Choice Rule for when DM emits it.

**Format-change protocol:** If this format changes, update this subsection first, then run `grep -rn 'All file operations and Bash commands must use this directory as the working root' claude/`. *(Note: the grep will also surface two in-file occurrences that are not consumer sites: the canonical block in this `### Canonical Worktree Context Block Template` subsection itself (which you just updated — it is the source of truth, not a consumer site), and the protocol sentence above that quotes the marker phrase verbatim. Both should be ignored. Every other hit from this file's `claude/` tree is an external consumer site to update in lockstep.)* Then update each consumer site in lockstep. Consumer sites currently live in `claude/references/templates/investigative-gate-templates.md`, `claude/references/templates/revision-delegation.md`, `claude/references/templates/intake-gate-templates.md`, and `claude/agents/pathfinder.md` (1 template). The dungeonmaster.md consumer sites were moved here by issue #310.

This block signals that all work for this task must be scoped to the specified directory. It is not a suggestion — it is a hard scope boundary.

## File Operation Rules

When `WORKING_DIRECTORY:` is present in the delegation prompt:

- **Scope all file operations to absolute paths under `{WORKING_DIRECTORY}`.** This applies to Read, Write, Edit, Grep, and Glob tool calls.
- **Never use relative paths.** Relative paths resolve against an unpredictable working directory and must not be used.
- **When `WORKING_DIRECTORY` is absent, behavior is unchanged** — operate in the main working tree as before.

## Bash Command Rules

- Always use absolute paths rooted in `{WORKING_DIRECTORY}`. Do not construct paths relative to an assumed current directory.
- Never use `cd ... &&` or any compound shell command to simulate a working directory change. This violates the Bash style rule defined in `~/.claude/references/bash-style.md` and does not persist the CWD across separate Bash calls.
- For tools that resolve configuration relative to CWD, use the tool's own directory flag where available (e.g., `pnpm --dir {WORKING_DIRECTORY} install`, `make -C {WORKING_DIRECTORY}`).
- If a tool has no CWD flag and cannot be invoked with an absolute path, surface the limitation rather than resorting to compound command chaining.

## Git Command Behavior

Git commands (commit, branch, status, diff, log) automatically operate on the worktree's branch when Bash is run within `{WORKING_DIRECTORY}`. No special handling is required — the worktree's branch is the active branch for the duration of the task.

## Role-Specific Additions

Each agent that receives the `WORKING_DIRECTORY:` block may define additional rules governing how the protocol applies to its specific responsibilities (e.g., where plan files are written, where documentation targets are set, how worktree creation is handled). Those additions are defined inline in each agent's definition and complement — but do not override — the shared rules above.

## Agents Not Affected by Worktree Isolation

Talekeeper is unaffected by worktree isolation. It writes to gitignored session logs (not to the working tree) and is user-invoked only.
