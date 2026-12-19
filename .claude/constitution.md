# Project Constitution — ai-tpk

This file defines repo-scoped invariants that govern all work in this repository. Violations of these principles must be caught at plan review (Ruinor) and rejected before execution proceeds. Because globally-installed agents (Pathfinder, Bitsmith, Ruinor) live at `~/.claude/agents/` and cannot load repo-scoped instructions from `~/.claude/`, the delegating root context (e.g., the Dungeon Master, or the Wayblade delivery skill) bridges the gap by inlining this constitution into every constitution-bearing (Pathfinder, Bitsmith, Ruinor) delegation prompt at delegation time.

## Definitions

**Session artifact:** any file written during a session that captures session-specific runtime state, output, or context. **Canonical anti-pattern (do not remove):** `~/.ai-tpk/session-context/current.json` from PR #187 — this example is the canonical reference for session-artifact violations across all agent definitions. Session artifacts MUST be session-namespaced (e.g., prefixed with `SESSION_TS` or a session-unique identifier) and MUST NOT use fixed/singleton paths shared across sessions.

**Static artifact:** any file that is not a session artifact — including documentation (e.g., `.claude/constitution.md`, `.claude/CLAUDE.md`), agent definitions (e.g., `~/.claude/agents/*.md`), configuration files (e.g., `claude/settings.json`), and per-repo (not per-session) artifacts. Static artifacts MAY use fixed paths. The shared parent directory `~/.ai-tpk/plans/{REPO_SLUG}/` is itself static; the per-session files inside it are session artifacts and ARE session-namespaced (e.g., `{SESSION_TS}-{feature-slug}.md`).

## Principle 1 — Parallel Session Isolation

ai-tpk is designed to support multiple sessions running concurrently. Every design, plan, and implementation must respect this invariant.

- Each session runs in its own isolated worktree — no two sessions share a working directory.
- No agent, hook, or artifact may write to a fixed/singleton path shared across sessions. (See Definitions above for what counts as a session artifact and the canonical anti-pattern.)
- All session artifacts (plan files, sidecar files, open-questions files) must be session-namespaced (e.g., prefixed with `SESSION_TS` or a session-unique identifier).
- No agent definition may assume it is the only active session.

## Principle 2 — Install-time Self-Containment

All artifacts in `claude/` (agents, skills, commands, hooks, references, settings) must be fully self-contained after `install.sh` copies them to `~/.claude/`. No runtime back-references to the repository are permitted — no relative paths that assume the repo exists on disk, no symlinks to repo directories, no instructions to read files at `.claude/` paths that only exist in the repo working tree.

## Principle 3 — Public Repository Hygiene

ai-tpk lives in a public GitHub repository and is developed by multiple contributors. Nothing committed to it may reveal a contributor's local environment.

- No committed content may contain details of a contributor's local machine or setup. This covers every file type — documentation, agent and skill definitions, scripts, code, test fixtures, examples, commit messages, and PR descriptions. The categories are:
  - **Local file system:** home-directory paths containing a real username, and absolute paths to a contributor's checkouts or tools.
  - **MCP servers:** the names of the MCP servers a contributor has configured, and their endpoints.
  - **Configurations:** contents or values from a contributor's own settings, dotfiles, shell profiles, or environment variables.
  - **Installed tools:** the tools, versions, and plugins installed on a contributor's machine, unless the project itself requires them.
  - **Accounts:** usernames, emails, account or tenant IDs, profile names, credentials, and tokens.
  - **Infrastructure:** hostnames, cluster and context names, and internal URLs.
- Examples, fixtures, and illustrative output MUST use invented, generic values (e.g., `/Users/example/my-repo`, `alice`, `example.com`, `my-cluster`).
- Public project identifiers are allowed: the repository's own owner and name, and its public URLs (e.g., the clone URL in `README.md`).
- This principle governs committed content only. Session artifacts under `~/.ai-tpk/` are not committed and are outside its scope.

## How These Principles Are Enforced

Three mechanisms enforce these principles across all work in this repository:

- **(a) `.claude/CLAUDE.md` summary** — the project-scope CLAUDE.md includes a `## Project Constitution` section that names all three principles, summarises them, and points here as the canonical source. Any reader of the project-scope instructions sees the principles without needing the DM injection path.
- **(b) DM injection** — `claude/agents/dungeonmaster.md`'s `### Project Constitution Injection` section specifies how DM inlines this file's contents into every Pathfinder, Bitsmith, and Ruinor delegation prompt. This is the primary/canonical enforcement path — see the preamble above for why. Other delegating root contexts (e.g., the Wayblade delivery skill) inject via the same shared block format; DM remains the enforcement backbone.
- **(c) Agent-level hooks** — `claude/agents/ruinor.md`'s `#### Constitution Compliance Check` section (in Phase 3) makes Principles 1 and 2 explicit checklist items on every plan and implementation review. Principle 3 reaches Ruinor through the injected constitution text. `claude/agents/bitsmith.md`'s "What Bitsmith Does NOT Touch" list names constitutional violations as a halt-and-escalate condition so conflicts surface before implementation rather than at review time.

**Severity rule.** A demonstrable violation of any principle is at minimum a MAJOR finding and may be CRITICAL depending on impact. The verdict for an artifact containing an unresolved constitutional violation must not be ACCEPT.

**Worked example.** Positive (anti-pattern, must reject): a plan step that writes `~/.ai-tpk/foo/current.json` is a violation. Negative (acceptable, do not flag): a plan step that creates `.claude/constitution.md` at a fixed path is acceptable because `.claude/constitution.md` is a static artifact per the Definitions section above.

**Worked example (Principle 3).** Positive (must reject): a doc example showing `/Users/jdoe/work/api` where `jdoe` is a real contributor's username, or naming an MCP server taken from a contributor's own configuration. Negative (acceptable, do not flag): the same example written as `/Users/example/my-repo`, or the `git@github.com:alkofu/ai-tpk.git` clone URL, which is the repository's own public address.
