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

This repository has a Project Constitution defining repo-scoped invariants that govern all work here. The two principles:

- **Parallel session isolation:** each session runs in its own worktree. No agent, hook, or artifact writes to a fixed path shared across sessions. Session artifacts are namespaced by `SESSION_TS` or another session-unique ID.
- **Install-time self-containment:** everything under `claude/` must work after `install.sh` copies it to `~/.claude/`. It must not use relative paths, symlinks, or reads of repo paths.

See `.claude/constitution.md` for the full text, severity rules, and how these principles are enforced.
