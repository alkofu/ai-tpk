# Project Instructions — ai-tpk

## Scope Clarification (Mandatory)

This repository has two scopes for Claude Code artifacts. Before creating or modifying any of the artifact types listed below, you MUST ask the user which scope they intend:

| Scope | Directory | Effect |
|-------|-----------|--------|
| **User scope** | `claude/` | Synced by install.sh to `~/.claude/` -- applies globally across all repos |
| **Repo scope** | `.claude/` | Applies only to this repository |

### When to ask

Before performing any of these actions, stop and ask: **"Repo scope (`.claude/`) or user scope (`claude/`)?"**

- Creating or modifying an **agent** (user scope: `claude/agents/`; repo scope: `.claude/agents/`)
- Creating or modifying a **skill** (user scope: `claude/skills/`; repo scope: `.claude/skills/`)
- Creating or modifying a **command** (user scope: `claude/commands/`; repo scope: `.claude/commands/`)
- Creating or modifying a **hook** (user scope: `claude/hooks/`; repo scope: `.claude/hooks/`)
- Creating or modifying a **reference** (user scope: `claude/references/`; repo scope: `.claude/references/`)
- Modifying **CLAUDE.md** (user scope: `claude/CLAUDE.md`; project scope: `.claude/CLAUDE.md`)
- Modifying **settings** (user scope: `claude/settings.json`; project-shared: `.claude/settings.json`; project-local: `.claude/settings.local.json`)

### Rules

1. **Ask first, act second.** Ask even when the request seems to imply a scope. Never assume it; fixing a misplaced artifact takes much longer than the question.
2. **Show the concrete paths.** Include the directory paths in the question so the user can confirm without remembering the mapping.

## Execution Mode Clarification (Mandatory)

Work here targets DM mode, default Claude mode, or both. You MUST ask the user which mode a change targets before starting it. The answer sets what the change may touch, so it does not break or confuse the other mode. The modes are:

| Mode | What it is | Examples |
|------|------------|----------|
| **DM mode** | A session run by the `dungeonmaster` agent, which delegates to subagents (Askmaw, Pathfinder, Bitsmith, and others; Ruinor and the specialists also run under `/wayblade`) | `claude/agents/dungeonmaster.md`, `claude/references/dm-*.md`, `/feature`, `/bug` |
| **Default Claude mode** | A Claude Code session not run by the `dungeonmaster` agent, including `/wayblade` | `/implement-issue`, `/wayblade` |
| **Both** | The artifact is loaded or run in either mode | `commit-message-guide`, `open-pull-request`, `claude/references/bash-style.md` |

### When to ask

Before performing any of these actions, stop and ask: **"DM mode, default Claude mode, or both?"**

- Creating or modifying an **agent**, **skill**, **command**, or **reference**
- Creating or modifying a **hook**, because some hooks act on subagent activity, which is routine in DM mode and limited to Ruinor and requested specialists under `/wayblade` (for example `talekeeper-enrich.sh`)
- Creating or modifying a **flow**: a change to the order of steps, the gates between them, or which agent handles what (for example in `dm-*.md` references or `claude/skills/wayblade/SKILL.md`). Wording and typo edits do not count.

Settings and CLAUDE.md files do not need this question, because they apply to every session regardless of mode.

### Rules

1. **Follow Scope Clarification rule 1.** A mode mismatch breaks artifacts: `/implement-issue` stops in DM mode, and DM-only gates have no effect in default Claude mode.
2. **Ask together with the scope question.** When the Scope Clarification question also applies, ask both in one message so the user answers once.
3. **Keep a DM-only change out of default-mode artifacts.** Do not add DM concepts (delegation to Askmaw, Pathfinder, or Bitsmith, DM phases, plan files under `~/.ai-tpk/plans/`) to a command, skill, or reference that runs in default Claude mode. Those agents are not part of that flow, so the text misleads the session.
4. **Keep a default-mode-only change out of DM flows.** Do not edit `claude/agents/dungeonmaster.md` or `claude/references/dm-*.md` for it, and do not change their behavior.
5. **Write a both-modes change in mode-neutral terms.** Name no DM-only agent or phase in it. When it must differ by mode, say so explicitly in the text.
6. **Find the mode of an existing artifact before editing it.** Check which agents, commands, and skills load it (`grep` for its name), and tell the user the result.
7. **Stop when a change would break a mode the artifact serves.** Ask the user how to proceed. `/wayblade` runs in default Claude mode and invokes several skills (see `claude/skills/wayblade/SKILL.md`), so changing one of them changes Wayblade.

## Repository Design Intent (Mandatory Context)

This repository is a **clone → run → forget** tool.

The workflow is:
1. User clones the repo
2. User runs `install.sh`
3. `install.sh` copies the contents of `claude/` (agents, skills, commands, hooks, references, settings, CLAUDE.md) to `~/.claude/`, and `src/mcp/wrappers/` to `~/.claude/wrappers/`. It also registers MCP servers. Additional harnesses may be supported in future.
4. The installed artifacts are fully self-contained — they carry no references back to the repo. The repo may be retained for future updates (re-run `install.sh` after `git pull`), but this is optional.

**Critical implication for all changes:** The installed artifacts carry **no back-references to this repository**. Once copied, they are standalone files at their destination. Any change you make must therefore be complete and self-contained within the artifact itself — do not add relative paths, symlinks, or runtime references that assume the repo still exists on disk.

This self-containment constraint applies to everything `install.sh` installs — the contents of `claude/` and `src/mcp/wrappers/`. It does **not** apply to repo-scope artifacts in `.claude/`, which are only active when the repo is checked out. When reviewing or authoring any artifact in `claude/` or `src/mcp/wrappers/`, always ask: *"Will this work correctly after being copied to its destination with no repo present?"*

## Project Constitution

This repository has a Project Constitution defining repo-scoped invariants that govern all work here. The three principles:

- **Parallel session isolation:** each session runs in its own worktree. No agent, hook, or artifact writes to a fixed path shared across sessions. Session artifacts are namespaced by `SESSION_TS` or another session-unique ID.
- **Install-time self-containment:** everything under `claude/` must work after `install.sh` copies it to `~/.claude/`. It must not use relative paths, symlinks, or reads of repo paths.
- **Public repository hygiene:** this is a public repository with multiple contributors. No committed content (docs, agent and skill files, scripts, code, fixtures, examples, commit messages, PR descriptions) may contain details of a contributor's local machine: file system paths with a real username, configured MCP servers, personal configurations, installed tools, or accounts (usernames, emails, IDs, profiles, tokens), plus hostnames, cluster and context names, and internal URLs. Use invented generic values in examples (`/Users/example/my-repo`, `alice`, `example.com`). The repository's own owner, name, and public URLs are fine.

See `.claude/constitution.md` for the full text, severity rules, and how these principles are enforced.
