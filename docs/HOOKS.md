# Hooks and Settings

This document covers Claude Code settings (including marketplaces) and the hooks installed by this repository: PermissionRequest, PreToolUse (Playwright MCP guards), SessionStart, UserPromptSubmit, SubagentStop, and Stop.

## Settings (`claude/settings.json`)

The settings file configures Claude Code's behavior, including plugins, marketplaces, and hooks.

### Marketplaces

Pre-configured marketplaces for plugin discovery:

- **claude-plugins-official** - Anthropic's official plugin repository
  - Source: `anthropics/claude-plugins-official` (GitHub)

### Hooks

Hooks allow you to run automated checks or tasks at specific points in your Claude workflow.

#### PermissionRequest Hook - Bash Style Enforcement, Write/Edit/Read Auto-Approve, and Request Logging

Runs when a tool call falls outside the `allowedTools` list and requires permission. Handles Bash commands and Write/Edit/Read tool calls.

**Behavior:**
1. Reads the permission request event from stdin
2. For `Write`, `Edit`, and `Read` tool calls: extracts the `file_path`, normalizes `~` and `$HOME` to the actual home directory, and checks for path traversal (`..` as a path component). Then:
   - Auto-approves `Write` and `Edit` calls whose path targets `~/.ai-tpk/`. `Read` calls to `~/.ai-tpk/` are also auto-approved here.
   - Auto-approves `Read` calls whose path targets an allowed `~/.claude/` config subdirectory or file (agents/, skills/, references/, commands/, hooks/, wrappers/, settings.json, CLAUDE.md). A symlink guard (`readlink -f`) is applied: if the resolved symlink target falls outside the allowlist, the call falls through to the normal dialog instead.
   - Falls through to the normal permission dialog for all other paths.
3. Extracts the Bash command and strips quoted strings to avoid false positives
4. Detects compound operators (`&&`, `;`, embedded newlines) and process substitution (`<(`, `>(`) — denies if found
5. Detects `--no-verify` (and `-n` for `git commit`) on `git commit` and `git push` commands — denies if found
6. Checks two narrowly-scoped auto-approve exceptions before the general allowedTools match:
   - **`jq` sidecar write** (`is_jq_sidecar_write`): auto-approves `jq … > "$TMP"` commands whose redirect target is a `*.json.tmp` path under `~/.ai-tpk/session-context/by-worktree/`. A five-phase guard sequence (pre-acceptance, path extraction, redirect-count, shape/path, structural defence-in-depth) enforces the narrow shape; a path-traversal guard (`..` component check) is applied to the redirect target. Intended to cover the first of the three-call atomic sidecar-write recipe used by Bitsmith and DM.
   - **`basename $(git rev-parse --show-toplevel)`** (`is_repo_slug_basename`): auto-approves this exact command (modulo internal whitespace) using byte-exact comparison with `LC_ALL=C` whitespace normalisation. Intended to cover DM's repo-slug derivation step. No Unicode normalisation is applied; homoglyph variants do not match.
7. For commands that pass the deny checks and are not matched by the exceptions: neutralizes simple variable expansions (`$VAR`, `${VAR}`, `~`) and checks if the result matches an `allowedTools` Bash pattern. Path-prefix-guarded entries for `bash ~/.claude/scripts/*.sh` (and the `$HOME`-expanded form) are included in the allowlist, allowing installed shell scripts under `~/.claude/scripts/` to be invoked unattended without broadly approving arbitrary `bash` calls. If the neutralized command matches, runs five safety guards; auto-approves if all pass
8. For commands that do not match any allowedTools pattern, or that fail a safety guard: appends a log entry to `~/.claude/permission-requests.log` and exits without output, leaving the normal permission dialog in place
9. Fails open (no output, exit 0) if `jq` is unavailable

**Why auto-approve?** Three distinct gaps are closed by this hook:
- **Bash with variable expansions:** Claude Code classifies commands containing `$VAR`, `${VAR}`, or `~` as "too-complex" and bypasses `allowedTools` pattern matching in `settings.json`, triggering a permission dialog even when the base command (e.g., `git log`, `mkdir`) is already trusted. The hook closes that gap by performing its own pattern match after neutralizing the expansions.
- **Write/Edit to `~/.ai-tpk/`:** Claude Code's internal permission matcher does not reliably expand `~` before comparing the requested path against the `Write(~/.ai-tpk/**)` / `Edit(~/.ai-tpk/**)` patterns in `settings.json`, triggering a permission dialog on every write to plan, lesson, and open-questions files. The hook closes that gap by performing its own path normalization and matching at runtime.
- **Read of `~/.claude/` config files:** Agents frequently need to read their own installed configuration (skills, agent definitions, references) from `~/.claude/`. Without hook-level approval, these reads trigger a permission dialog despite being listed in `allowedTools`, because `~` expansion is not reliably applied by Claude Code's internal matcher. The hook closes that gap using an explicit allowlist (`is_allowed_claude_read_path`) that covers only configuration subdirectories — runtime state directories (`projects/`, `sessions/`, `history.jsonl`, etc.) are intentionally excluded and continue to require explicit user approval.
- **Narrow exceptions for high-frequency safe commands with `$(…)`:** Two high-frequency commands — the `jq` sidecar-write step and `basename $(git rev-parse --show-toplevel)` — contain `$(` which causes Guard 5 (`is_simple_expansion_only`) to block auto-approval even though both commands are structurally safe. Rather than broadening Guard 5 (which would weaken the general defence), the hook applies two dedicated matchers (`is_jq_sidecar_write` and `is_repo_slug_basename`) that verify the exact safe shape before auto-approving. All other commands containing `$(` continue to fall through to the manual dialog.

**Safety guards (auto-approve path only):**

| Guard | What it blocks |
|-------|---------------|
| Dangerous keywords | `eval`, `exec`, `source`, `sudo` as standalone words (whitespace-delimited to avoid false positives on `--exec-path`, `--source`) |
| `git -c` injection | `git -c key=val` config overrides that can redirect git to arbitrary executables |
| `python -c` / `python3 -c` | Inline code execution arguments |
| `npx` | All `npx` commands (arbitrary package download cannot be distinguished from local project scripts) |
| Complex constructs | Backticks, `$(...)`, pipes, redirections, and complex parameter expansions beyond `$VAR`/`${VAR}` |

All guards operate on single-quote-stripped input so that dangerous constructs inside double-quoted strings (e.g., `--format="$(date)"`) remain visible and are caught.

**Purpose:** Enforces the bash style rules defined in `claude/references/bash-style.md` at the permission stage. Eliminates disruptive permission dialogs for trusted commands that contain simple variable expansions, while keeping the human permission checkpoint intact for commands that are not covered by `allowedTools` or that fail a safety guard.

**Configuration:**
- Script: `claude/hooks/permission-learn.sh`
- Type: PermissionRequest hook
- Timeout: 5 seconds
- Requires `jq`; fails gracefully if unavailable

**Log format** (`~/.claude/permission-requests.log`):

```
2026-04-09T14:27:44Z | agent_type=Bitsmith | agent_id=abc123 | [auto-approved] command=git log --format=$FORMAT
2026-04-09T14:27:50Z | agent_type=Bitsmith | agent_id=abc123 | command=docker ps
2026-04-09T14:27:55Z | agent_type=Bitsmith | agent_id=abc123 | [auto-approved] write_path=/home/alice/.ai-tpk/plans/repo/plan.md
2026-04-09T14:28:02Z | agent_type=Quill | agent_id=def456 | [auto-approved] read_path=/home/alice/.claude/skills/commit-message-guide/SKILL.md
```

Auto-approved entries include the `[auto-approved]` marker; calls falling through to the permission dialog have no marker. Write/Edit auto-approvals use `write_path=`; Read auto-approvals use `read_path=`.

**Examples:**
- Denied: `git status && git diff` (contains `&&` — agent is told to split into separate calls)
- Denied: `cd repo ; npm install` (contains `;`)
- Denied: `diff <(sort a.txt) <(sort b.txt)` (process substitution — agent is told to use temp files)
- Denied: `git commit --no-verify -m "msg"` (bypasses pre-commit hooks)
- Denied: `git commit -n -m "msg"` (short form of `--no-verify` for `git commit`)
- Denied: `git push --no-verify` (bypasses pre-push hooks)
- Auto-approved: `jq '. + {"PR_NUM": 42}' "$SIDECAR" > "$HOME/.ai-tpk/session-context/by-worktree/my-feature.json.tmp"` (matches `is_jq_sidecar_write`: first token is `jq`, target is a `.json.tmp` path under `by-worktree/`, five-phase guard passes)
- Auto-approved: `basename $(git rev-parse --show-toplevel)` (matches `is_repo_slug_basename`: byte-exact match after LC_ALL=C whitespace normalisation)
- Logged + normal dialog: `jq '.' > /tmp/out.json` (target path is not under `~/.ai-tpk/session-context/by-worktree/` — falls through)
- Logged + normal dialog: `basename $(pwd)` (does not match the exact `is_repo_slug_basename` shape — falls through)
- Auto-approved: `bash ~/.claude/scripts/git-preflight.sh merge-pr` (matches path-prefix-guarded `bash ~/.claude/scripts/*.sh *` entry; all safety guards pass)
- Auto-approved: `git log --format=$FORMAT` (matches `git *`, simple expansion only, no safety guard triggered)
- Auto-approved: `mkdir -p $HOME/.config` (matches `mkdir *`)
- Auto-approved: `ls ~/projects` (matches `ls *`, tilde is a simple expansion)
- Auto-approved: `gh pr list --repo $REPO` (matches `gh pr *`)
- Auto-approved: `Write to ~/.ai-tpk/plans/repo/plan.md` (matches user-scoped artifact path; `~` expanded at runtime)
- Auto-approved: `Edit to $HOME/.ai-tpk/lessons/candidates.jsonl` (matches user-scoped artifact path; `$HOME` expanded at runtime)
- Auto-approved: `Read ~/.claude/skills/commit-message-guide/SKILL.md` (allowed config subdirectory)
- Auto-approved: `Read ~/.claude/agents/bitsmith.md` (allowed config subdirectory)
- Auto-approved: `Read ~/.claude/CLAUDE.md` (allowed exact-match file)
- Logged + normal dialog: `Read ~/.claude/projects/proj/conversation.jsonl` (sensitive runtime data — not in allowlist)
- Logged + normal dialog: `Read ~/.claude/history.jsonl` (sensitive runtime data — not in allowlist)
- Logged + normal dialog: `Read ~/.ssh/id_rsa` (outside all allowed paths)
- Logged + normal dialog: `docker ps` (single command not in allowedTools)
- Logged + normal dialog: `grep "a && b" file.txt` (compound operator inside a quoted string — no false positive on deny; no allowedTools pattern match — falls through)
- Logged + normal dialog: `gh extension install $PKG` (no matching allowedTools pattern for `gh extension`)
- Logged + normal dialog: `git log --format="$(date)"` (safety guard: `$(...)` inside double quotes)
- Logged + normal dialog: `git -c core.editor="vi" diff` (safety guard: `git -c` config injection)
- Logged + normal dialog: `python3 -c "code"` (safety guard: `python3 -c`)
- Logged + normal dialog: `sudo rm -rf $DIR` (safety guard: dangerous keyword `sudo`)
- Logged + normal dialog: `Write to /tmp/output.txt` (path not in allowed set — falls through to normal dialog)
- Allowed: `echo -n hello`, `git log -n 5` (context-aware: `-n` only blocked in `git commit` context)

#### PreToolUse Hooks - Playwright MCP Guards

Two hooks guard the Playwright MCP server's browser tools. Both read only the raw hook payload, so neither needs `jq`:

- `playwright-unsafe-code-guard.sh` (matcher `mcp__playwright__browser_run_code_unsafe`) denies every call, as a second layer behind the `permissions.deny` rule for the same tool.
- `playwright-navigate-guard.sh` (matcher `mcp__playwright__browser_navigate|mcp__playwright__browser_tabs`) denies a call whose `url` does not start with `http://` or `https://`, and lets calls without a `url` through to the normal permission check.

Tests: `claude/hooks/test-playwright-unsafe-code-guard.sh` (which also checks that `settings.json` wires both hooks and the related deny rules) and `claude/hooks/test-playwright-navigate-guard.sh`. See [MCP.md](MCP.md) for the browser's other protections.

#### SessionStart Hook - Terminal Tab Title Restore and OSC 6800 Emit

Runs at the start of every Claude Code session. For resumed sessions, restores the previously stored tab title. For fresh sessions (e.g., after `/new`), resets the tab to the repo or directory name so the previous session's stale title does not persist until the Stop hook generates a new one. Title generation from conversation content is handled by the Stop hook (`tab-rename-stop.sh`).

On every SessionStart (before the title restore logic), the hook emits an OSC 6800 escape sequence carrying structured session metadata. See "OSC 6800 Session Metadata" below for the payload schema and emission rules.

**Pending-items nudge.** When task-observer observations (`~/.ai-tpk/observations/`) or open everwise lessons (`~/.ai-tpk/lessons/`) are waiting, the hook prints one `systemMessage` JSON line, which Claude Code shows to the user. It counts only observation files whose names match the review-observations pattern. A lesson counts once per `lesson_id`, and only when every record with that ID has `status: open`; lines that are not JSON objects are skipped. A skill with three or more observations is flagged for a GitHub issue; observations under the `none` group never are. Plain SessionStart stdout reaches only the model, which is why the message is JSON. The hook's other output goes to `/dev/tty` or is discarded, so stdout carries only that line. Nothing is printed when there are no pending items, when `jq` is missing, or after a compaction (`source: compact`).

**Purpose:** Ensures the tab title always reflects the current session on startup — either a stored title for resumed sessions or a neutral repo/directory default for fresh sessions. Script: `claude/hooks/session-start.sh`.

**Non-obvious behaviors:** `--name` override is detected via process ancestry (walks up to 3 levels); `-n` is intentionally excluded to avoid false positives. When `--name` is detected the hook exits immediately — OSC 6800 is suppressed along with the title restore. Fresh-session neutral title is derived from the git repo basename when inside a repo, or the directory basename otherwise — matching the context used by the Stop hook. The neutral default is not persisted to `~/.claude/session-titles/`, so the Stop hook's single-fire guard is not tripped and the AI-generated title replaces it after the first exchange.

**Supported terminals and detection:**

| Terminal | Detection | Title mechanism |
|----------|-----------|-----------------|
| tmux | `$TMUX` non-empty | `tmux rename-window` |
| cmux | `$CMUX_WORKSPACE_ID` set (primary) or `$TERM_PROGRAM=ghostty` (fallback) | `cmux rename-tab` CLI; OSC 0 escape if `cmux` not in PATH |
| iTerm2 | `$TERM_PROGRAM=iTerm.app` | OSC 0 escape sequence (`\033]0;...\007`) |

**Detection rationale:** tmux is checked before `$TERM_PROGRAM` because the tmux window name is the visible label regardless of the host terminal emulator (e.g., iTerm2 running in tmux integration mode shows the tmux window name, not the iTerm2 tab title).

**Async and timeout:** The hook runs asynchronously with a 30-second timeout so that title restore does not block session startup.

#### UserPromptSubmit Hook - Model Fit Advisor

Runs on the first prompt of each session. A single Haiku classifier call rates the task on two axes: the model tier (`haiku`, `sonnet`, or `opus`) and the effort tier (`low`, `medium`, `high`, `xhigh`, or `max`). The hook compares the model tier with the configured model:

- **Same model tier:** the prompt runs, with the effort rating injected as `additionalContext`.
- **Different model tier (either direction):** the prompt is blocked before it reaches the model, with a reason suggesting `/model <tier>`. The block reason also carries the effort rating, since the context is not injected again on the next message. The blocked prompt is saved, so after switching (or not) you send `go` and the hook replays the saved prompt as `additionalContext` for that message. You don't need to copy and paste it.
- **Configured model unknown** (unset, `default`, or a name containing no tier): the model rating and the effort rating are both injected as `additionalContext`, and the main model opens its reply with a one-line suggestion only when it differs from what it is running as.

The effort rating is always advisory. The main model opens its reply with a one-line `/effort <tier>` suggestion only when it can tell its own effort level and the two differ by a step or more. The hook never switches the model or the effort itself.

**Purpose:** Catches sessions that start on a model or an effort level that is ill-suited to the task, at the point where switching is cheapest (the cached context is still small). Script: `claude/hooks/model-fit-advisor.sh`.

**Non-obvious behaviors:**
- Single-fire guard: a marker at `~/.claude/model-fit-advised/{session_id}` is written *before* classifying, so a failed or slow call is not retried on later prompts. Resumed sessions are not reclassified.
- Skip conditions: a first prompt that starts with `/` or is shorter than 15 characters (for example `go`, `continue`, `/model sonnet`) exits before the marker is written, so the session's first task prompt is still classified. Session ids must match `^[A-Za-z0-9._-]+$`, or the hook exits without touching the filesystem.
- Marker pruning: when a new session is classified, marker files in `~/.claude/model-fit-advised/` that have not changed for 14 days are deleted. A session idle that long is classified again if it resumes.
- Replay: a blocked prompt is not added to the conversation, so the hook writes it into the marker file. The next prompt in the session finds a non-empty marker, injects the saved prompt verbatim with an instruction to treat it as the task when the new message is just "go"/"continue" (and to ignore it when the new message repeats it), then empties the marker. It replays once. If the prompt can't be saved, the hook doesn't block.
- Calls `claude -p --model haiku` without `--bare`, because `--bare` skips keychain/OAuth login and fails with "Not logged in" on subscription accounts. Hooks, tools, and MCP are disabled on the subprocess instead (`--settings '{"disableAllHooks":true}' --strict-mcp-config --tools ""`), and `MODEL_FIT_ADVISOR_CHILD=1` is a second recursion guard.
- Hook input has no model field, so the session model is resolved as:
  1. the `model` key of a settings file (`{cwd}/.claude/settings.local.json`, `{cwd}/.claude/settings.json`, `~/.claude/settings.json`) modified after the `claude` process started, because `/model` saves its choice there;
  2. the `--model` flag, read from the arguments of the nearest ancestor process named `claude` (`ps`);
  3. `ANTHROPIC_MODEL`;
  4. the `model` key of those settings files, in that order.
  The settings check has a limit: a settings file with a `model` key that is modified after startup wins over the launch flag. An unrelated edit to one of those files (for example to another key while it still holds a `model`) can therefore override the real model. The hook fires on the first prompt, so this matters mainly for resumed sessions, where the file may be edited before the first prompt.
- The status line input does carry the live model, but it is not used: installing a `statusLine` from the template would overwrite one set by another tool (e.g. a terminal integration).
- The classifier is told to pick the higher tier when unsure, because a wrong downgrade costs rework while a wrong upgrade costs only tokens.
- Fails open: missing `jq`/`claude`, a classifier error, or no output line that matches `<model tier>:<effort tier>:<reason>` produces no output and exit 0. The first matching line is used, so a preamble line or a backtick around the verdict is ignored. Whitespace around the colons and letter case are ignored, and the effort tier is optional: a model-only line (`<model tier>: <reason>`) still drives the model check, with the effort text left out.
- The effort rating is never injected into the conversation, because the main model cannot read its own effort level from a hook. It appears only in the block reason on a model-tier mismatch.
- Set `MODEL_FIT_ADVISOR_DISABLE=1` in the environment to switch it off without editing settings. This disables the effort rating too, since both come from the same hook.

**Synchronous and timeout:** The hook must run synchronously to block or inject context, so it adds roughly 2-3 seconds to the first prompt of a session. The classifier call is killed after 20 seconds, and the hook exits silently, so the hook's own 30 second limit is not reached.

#### SubagentStop Hook - Session Capture

Runs after every sub-agent completion to capture raw session event data.

**Purpose:** Appends raw sub-agent completion events to `~/.ai-tpk/logs/{REPO_SLUG}/talekeeper-raw.jsonl` for later enrichment. Script: `claude/hooks/talekeeper-capture.sh`.

**Non-obvious behavior:** Filters out `hook-agent-*` events — Stop hook agents are not real sub-agents and must not pollute the log. Always exits 0; logging must never block the session.

#### Stop Hook - Session Enrichment

Two Stop hooks run asynchronously when you end a Claude session. This section covers session enrichment. See "Stop Hook - Terminal Tab Title Generation" below for the tab rename hook.

Note: A second Stop hook (`tab-rename-stop.sh`) also fires asynchronously for terminal tab renaming — see below.

**Session enrichment (async):**

Processes the raw sub-agent event log captured during the session into a structured enriched JSONL chronicle. Script: `claude/hooks/talekeeper-enrich.sh`.

**Non-obvious behaviors:** Filters out `hook-agent-*` events and `talekeeper` self-captures. Reads each agent's transcript file (`agent_transcript_path`) and sums token usage across all assistant turns. Clears the raw log on success.

**Enriched Chronicle Schema:**

Each JSONL line in `~/.ai-tpk/logs/{REPO_SLUG}/talekeeper-{session_id}.jsonl` contains:

| Field | Type | Description |
|-------|------|-------------|
| `timestamp` | string (ISO 8601) | When the sub-agent event was captured |
| `event_type` | string | Hook event name (typically `SubagentStop`) |
| `agent_type` | string | Name of the agent (e.g., `pathfinder`, `bitsmith`, `ruinor`) |
| `agent_id` | string | Unique identifier for the agent invocation |
| `session_id` | string | Session ID correlating all events in a session |
| `summary` | string | Structural summary of the agent's completion (not free-text input) |
| `verdict` | string or null | For reviewer agents only: `ACCEPT`, `REVISE`, `REJECT`, or `ACCEPT-WITH-RESERVATIONS`; `null` otherwise |
| `agent_transcript_path` | string or null | For SubagentStop events: path to the agent's JSONL transcript in `~/.claude/projects/`; `null` for non-SubagentStop events |
| `input_tokens` | integer | Total input tokens consumed by the agent (summed across all assistant turns); `0` when transcript is unavailable |
| `output_tokens` | integer | Total output tokens produced by the agent; `0` when transcript is unavailable |
| `cache_creation_input_tokens` | integer | Total tokens written to the prompt cache by the agent; `0` when transcript is unavailable |
| `cache_read_input_tokens` | integer | Total tokens read from the prompt cache by the agent; `0` when transcript is unavailable |

The `agent_transcript_path` field enables downstream tools (like Everwise Scout) to discover and read raw subagent transcripts for deeper analysis. The token fields enable Everwise to identify agents or sessions with disproportionate token consumption without requiring direct transcript access.

#### Stop Hook - Terminal Tab Title Generation and OSC 6800 Emit

Runs after every Claude turn (Stop hook) to generate and store an AI-derived terminal tab title. Title generation fires once per session — subsequent Stop hook invocations are no-ops once a title file exists for the session. On every Stop invocation (before the single-fire title guard), the hook also emits an OSC 6800 escape sequence carrying structured session metadata. See "OSC 6800 Session Metadata" below for the payload schema and emission rules.

**Purpose:** Generates an AI-derived terminal tab title after the first exchange and stores it for future session resume. Script: `claude/hooks/tab-rename-stop.sh`.

**Non-obvious behaviors:**
- OSC 6800 emission runs before the single-fire title guard, so the sidecar is always read and metadata is always broadcast on every turn regardless of whether a title already exists.
- `--name` suppression for OSC 6800: emission is skipped (via the same `_tab_rename_check_name_override` function) when `--name` is detected. The single-fire title guard still runs independently — `--name` does not suppress that path.
- Single-fire guard: once `~/.claude/session-titles/{session_id}` exists, the hook exits immediately after OSC 6800 emission — subsequent Stop invocations do not re-generate the title.
- `--name` sentinel: if launched with `--name`, the hook writes an *empty* sentinel file. This locks the title to whatever the terminal already shows and causes `session-start.sh` to exit silently on resume.
- Minimum 1 user message required before title generation — sessions that end before the first exchange produce no title.
- Uses `claude -p --bare --model haiku` in pipe mode to generate the title; pipe mode (`-p`) does not fire session hooks, preventing recursive invocation.

**Supported terminals and detection:** Same table as the SessionStart hook above.

**Async and timeout:** The hook runs asynchronously with a 30-second timeout so that title generation does not block the user between turns.

---

## OSC 6800 Session Metadata

`lib-osc-session-metadata.sh` is a shared library sourced by both `session-start.sh` and `tab-rename-stop.sh`. It exports a single function, `_osc_session_metadata_emit`, which writes an OSC 6800 escape sequence to `/dev/tty` carrying a JSON payload of session context. The ai-dungeon terminal app listens for this sequence to receive structured session state without polling or IPC.

**When it fires:**

| Hook | Fires | Suppressed by |
|------|-------|---------------|
| SessionStart | Every SessionStart | `--name` flag detected in process ancestry |
| Stop (`tab-rename-stop.sh`) | Every Stop turn | `--name` flag detected in process ancestry |

The sequence is emitted before the tab-rename single-fire guard in the Stop hook, so it broadcasts on every turn, not just the first.

**Modes:**

The function operates in one of two modes based on whether the `cwd` is inside a `.worktrees/` path:

- **Worktree mode:** Reads `SESSION_TS`, `SESSION_SLUG`, `PR_NUM`, and `ISSUE_NUM` from the session-context sidecar (`~/.ai-tpk/session-context/by-worktree/{worktree-slug}.json`). If the sidecar is missing or lacks the required fields, the function returns silently — no sequence is emitted.
- **Advisory mode:** Computes `SESSION_TS` and `SESSION_SLUG` locally (current timestamp and directory basename). `PR_NUM` and `ISSUE_NUM` are omitted.

**Escape sequence format:**

```
ESC ] 6800 ; {JSON} BEL
```

The JSON payload uses `with_entries(select(.value != null))` — fields that are null or empty are omitted entirely. Required fields (`SESSION_TS`, `SESSION_SLUG`, `WORKING_DIRECTORY`) are validated non-empty before emission.

**Payload schema:**

| Field | Type | Description |
|-------|------|-------------|
| `SESSION_TS` | string | Session timestamp in `YYYYMMDD-HHmmss` format; from sidecar in worktree mode, computed locally in advisory mode |
| `SESSION_SLUG` | string | Session slug (worktree slug in worktree mode, directory basename in advisory mode) |
| `WORKING_DIRECTORY` | string | Absolute path of `cwd` passed to the hook |
| `BRANCH` | string | Current git branch; omitted when HEAD is detached |
| `WORKTREE` | string | Basename of the worktree directory; emitted only when HEAD is detached (replaces `BRANCH`) |
| `REPO` | string | `owner/name` from `gh repo view`; falls back to remote URL parsing; omitted if neither resolves |
| `PR_NUM` | integer | Pull request number; written by `/open-pr` on successful PR creation; omitted until then |
| `ISSUE_NUM` | integer | GitHub issue number; written by the Worktree Creation Subroutine when `/feature-issue` was used; omitted otherwise |

**Sidecar file (`~/.ai-tpk/session-context/by-worktree/{worktree-slug}.json`):**

This file is the source of truth for fields that cannot be derived at hook-fire time. It is written atomically (`tmp-then-mv`) by two writers:

- **Worktree Creation Subroutine (step 4a):** writes `SESSION_TS`, `SESSION_SLUG`, and optionally `ISSUE_NUM` when the worktree is created. The subroutine's bash block is authored by DM (using literal-string substitution for `{SESSION_TS}`, `{SESSION_SLUG}`, and `{WORKTREE_PATH}`) and delegated to Bitsmith for execution.
- **`/open-pr` command:** writes `PR_NUM` after `gh pr create` returns successfully.

Both writers use `jq '. + {…}'` to merge fields, preserving any pre-existing keys. Advisory sessions do not create a sidecar; the hook handles them locally.

**`ISSUE_NUM` recording flow:** `/feature-issue` does not write the sidecar directly — the worktree does not yet exist when the command runs. Instead, DM stores the parsed issue number in its session context as `SESSION_ISSUE_NUM`. When DM later runs the Worktree Creation Subroutine, it substitutes `SESSION_ISSUE_NUM` into the sidecar-write bash block as the literal value of `ISSUE_NUM_VALUE`. See `claude/commands/feature-issue.md` and `claude/references/worktree-creation-subroutine.md` step 4a for the authoritative bash block.

**Dependencies:** Requires `jq`. Both `session-start.sh` and `tab-rename-stop.sh` guard on `jq` availability before sourcing this library, so it is effectively jq-gated. The library also performs its own `command -v jq` guard for standalone use.

**Script:** `claude/hooks/lib-osc-session-metadata.sh` (sourced, not executed directly).
