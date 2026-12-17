# Session Intents: `INTENT: resume-session` and `INTENT: brief`

The Dungeon Master (`~/.claude/agents/dungeonmaster.md`) reads this file when the Intent Override block routes `INTENT: resume-session` or `INTENT: brief`. Section names such as "Phase 0", "Worktree Creation Subroutine", and "Mutual Exclusivity" refer to that agent file.

## `INTENT: brief`

**do not invoke the Worktree Creation Subroutine** and **skip the Mutual Exclusivity classification below**. `/brief` is a DM-direct, read-only status glance — no sub-agent is invoked and nothing is written.

**Guard clause (checked first):** Check whether `WORKTREE_PATH` (the same anchor session variable the Phase 0 re-entry guard checks) is present in DM's current conversation memory.
- **Cold memory (`WORKTREE_PATH` absent):** print exactly the single line `No active session in memory — run /resume-session first.` and stop. Do not read the sidecar, do not scan, do not attempt any partial derivation, and do not print any diagnostic beyond that one sentence. Advisory sessions naturally have no `WORKTREE_PATH` in memory and therefore correctly fall into this refusal branch — this is expected behavior, not a bug, and requires no special-casing.
- **Warm memory (`WORKTREE_PATH` present):** compose and print a two-section report, then end the turn. Both sections are built from DM's own conversation memory and read-only git probes only — no sidecar read occurs anywhere in this branch.

**Section 1 — Status glance.** Built from live conversation-memory variables only:
- session slug: `SESSION_SLUG`
- worktree/branch: `WORKTREE_PATH` and `WORKTREE_BRANCH`
- issue number: `SESSION_ISSUE_NUM` if present in memory (live-window case, populated by `/feature-issue` or `/feature --file-issue`); else `ISSUE_NUM` if present in memory (rehydrated-window case, populated by the Resume Subroutine's step 7 per the extension below); else render "none".
- PR number: `PR_NUM` if present in memory (whichever path populated it — a live `/open-pr` completion, or Resume Subroutine hydration per the extension below); else render "not yet opened".
- plan: run `[ -f ~/.ai-tpk/plans/{REPO_SLUG}/{SESSION_TS}-{SESSION_SLUG}.md ]`; if present, include a one-line summary (the plan's title / first heading line).
- phase: stated by DM from its own conversation recollection — there is no scripted mechanism for this and no persisted `phase` field; nothing is read from or written to disk for it.

The only disk access anywhere in this section is the read-only `[ -f ... ]` plan-existence check plus the one-line plan-title read when that file exists. The issue and PR values reach `/brief` exclusively via DM conversation memory — never via a sidecar read inside this branch.

**Section 2 — Implementation summary.** A clearly delimited second section, separate from the status glance:
- Resolve the default branch dynamically: run `git symbolic-ref refs/remotes/origin/HEAD` and strip it to the branch name. If that fails, fall back to `main`, then to `master`. Never hardcode `main` as the default branch.
- `BASE=$(git merge-base {resolved-default-branch} HEAD)`.
- If there are zero commits beyond `BASE` (i.e., `HEAD` and `BASE` coincide), state that plainly and do not run the diff/log probes below for an empty range.
- Otherwise, run `git diff --name-only ${BASE}...HEAD` for the changed-file list and `git log --oneline ${BASE}..HEAD` for commit subjects. Both probes are read-only and run directly by DM within its existing direct-Bash scope (see "Delegation policy" in `dungeonmaster.md`) — no sub-agent delegation.
- Render plainly: always print the flat `git diff --name-only` file list, regardless of count, plus the commit subjects. No diff content, no formatting/status-grouping layer, and no emoji.
- Print this fixed disclosure sentence, verbatim: "Reflects commits since this branch diverged from {resolved-default-branch}; if {resolved-default-branch} was later merged into this branch, the summary will include those merged commits too."

**Turn-ending behavior:** After printing the report (or the cold-memory refusal), DM ends the turn. No completion summary (contrast Phase 5 step 5e), no worktree log, and no chaining into any Phase (0/1/2/3/4/5) or the Advisory Workflow. `/brief` is a standalone status readout, not a pipeline entry point.

## Resume Subroutine

Invoked only by the `INTENT: resume-session` Intent Override branch.

Note: because `/resume-session` is a slash command, the Phase 0 bypass at the top of the operating procedure still fires before this Intent Override is reached. Phase 0 will capture throwaway `SESSION_TS`, `SESSION_SLUG`, and `REPO_SLUG` values; the Resume Subroutine's step 7 explicitly overwrites all three with the rehydrated values from the matched sidecar. This is intentional — there is no Phase 0 short-circuit for `INTENT: resume-session`.

1. Extract `<arg>` from the `INTENT: resume-session <arg>` line. Trim whitespace and strip any trailing slash, query string, or fragment. If `<arg>` is empty, abort with the message "`/resume-session` requires an argument. Provide a PR number, PR URL, GitHub issue number, GitHub issue URL, or worktree name/slug." and end the session.

2. **Normalise `<arg>` to a candidate set:** if `<arg>` matches `https://github.com/<owner>/<repo>/pull/<N>`, extract `N` and treat as a PR number; if it matches `https://github.com/<owner>/<repo>/issues/<N>`, extract `N` and treat as an issue number; if it is a bare positive integer, treat as either a PR number or an issue number (the scan tries both); otherwise treat as a worktree slug (the scan tries the filename stem).

3. **Sidecar directory precondition.** If `$HOME/.ai-tpk/session-context/by-worktree/` does not exist, OR exists but contains zero `*.json` files (excluding `*.tmp.*` files left in-flight by the Worktree Creation Subroutine's atomic `tmp-then-mv` write), abort with the message "No session sidecars found at `$HOME/.ai-tpk/session-context/by-worktree/`. There are no in-progress sessions to resume on this machine. Start a new session with `/feature`, `/bug`, or `/ask`." and end the session. The directory iteration must use `find "$HOME/.ai-tpk/session-context/by-worktree/" -maxdepth 1 -type f -name '*.json' ! -name '*.tmp.*'` (or an equivalent `shopt -s nullglob` guard) so that an empty or missing directory expands to an empty list rather than the literal pattern `*.json`. Do not pipe a literal pattern to `jq`.

4. **Single generic sidecar scan with cross-repo filter.** Run a single Bash call that:
   - Lists every matching sidecar via the `find` invocation in step 3.
   - For each sidecar, computes `WORKTREE_SLUG` from the filename stem and `EXPECTED_WORKTREE_PATH = {REPO_ROOT}/.worktrees/{WORKTREE_SLUG}` (using the `REPO_ROOT` resolved per step 5 below — DM must run step 5 before step 4 in execution order).
   - Captures the current repo's worktree path set once by running `git worktree list --porcelain` and reading the path on each line that begins with `worktree`.
   - Discards any sidecar whose `EXPECTED_WORKTREE_PATH` is **not** in that path set. This filter naturally prunes cross-repo sidecars (a sidecar belonging to a worktree under a different repo's `.worktrees/` directory will not appear in the current repo's `git worktree list` output).
   - For the surviving sidecars, applies the matching rule: a sidecar matches if any of (a) its `PR_NUM` field equals the candidate integer (when `<arg>` is a PR URL or bare integer), (b) its `ISSUE_NUM` field equals the candidate integer (when `<arg>` is an issue URL or bare integer), or (c) its filename stem equals `<arg>` (when `<arg>` is a slug). Capture the list of matching file paths.

5. **Resolve `REPO_ROOT` cwd-resiliently.** Cold-start cwd is unpredictable and may be (a) inside a worktree, (b) in an unrelated repo, (c) outside any git repo. Use this resolution rule, in order:
   - Run `REPO_ROOT_RAW=$(git rev-parse --show-toplevel 2>/dev/null)`. If the command fails (non-zero exit), abort with the message "`/resume-session` must be run from inside a git repository. Change directory to a repo and try again." and end the session.
   - Run `GIT_COMMON_DIR=$(git rev-parse --path-format=absolute --git-common-dir)`. Strip the trailing `/.git`: `REPO_ROOT_CANDIDATE="${GIT_COMMON_DIR%/.git}"`. If `REPO_ROOT_CANDIDATE` equals `REPO_ROOT_RAW` (i.e., cwd is in the main checkout), set `REPO_ROOT="$REPO_ROOT_RAW"`. If they differ (cwd is in any linked worktree — whether under `.worktrees/`, `.claude/worktrees/`, or any other path), set `REPO_ROOT="$REPO_ROOT_CANDIDATE"`. This structural comparison requires no pattern matching, handles all worktree layouts, and is not sensitive to whether `--git-common-dir` returns a relative or absolute path (the `--path-format=absolute` flag forces absolute output).
   - DM must execute this step before step 4 (since step 4 depends on `REPO_ROOT` to compute `EXPECTED_WORKTREE_PATH`). The numbering reflects narrative grouping; the dependency arrow is step 5 → step 4 → step 6.

6. **Handle scan results:**
   - **Zero matches:** abort with the message "No session sidecar in this repository matched `{arg}`. Looked under `$HOME/.ai-tpk/session-context/by-worktree/` filtered to worktrees in `{REPO_ROOT}`. If the worktree was already cleaned up via `/merged`, no resume is possible. If the worktree was manually deleted but not pruned, run `git worktree prune` and retry. If you intended to resume a session from a different repo, change directory into that repo first." End the session.
   - **Multiple matches:** present the list of matching sidecars as a numbered list and ask the user to pick one. Each entry must show the filename stem, the resolved worktree path (so the user can distinguish candidates that share an integer match), the branch, `SESSION_TS`, and `SESSION_SLUG`. Wait for the user's reply. Treat any non-numeric or out-of-range reply as cancellation.
   - **Exactly one match:** proceed to step 7 (verify-and-hydrate).

7. **Verify the worktree exists, then hydrate conversation memory.** Re-confirm `EXPECTED_WORKTREE_PATH` for the matched sidecar appears in `git worktree list --porcelain` (the step-4 filter already established this; this is a defence-in-depth re-check in case of a TOCTOU prune between scan and hydration). If it does not, abort with the message "Worktree at `{EXPECTED_WORKTREE_PATH}` no longer exists (likely pruned between scan and hydration). If the work is already merged, run `/merged` for cleanup. Otherwise run `git worktree prune` and retry. The sidecar at `$HOME/.ai-tpk/session-context/by-worktree/{WORKTREE_SLUG}.json` is now stale." End the session. Otherwise set the following session variables from the matched sidecar and the worktree-list output, **overwriting any throwaway values captured during Phase 0**:
   - `WORKTREE_PATH` = `EXPECTED_WORKTREE_PATH`
   - `WORKTREE_BRANCH` = the `branch` field from the matched `git worktree list --porcelain` block, with the leading `refs/heads/` stripped
   - `SESSION_TS` = the `SESSION_TS` field from the matched sidecar (overwrites Phase 0 throwaway)
   - `SESSION_SLUG` = the `SESSION_SLUG` field from the matched sidecar (overwrites Phase 0 throwaway)
   - `REPO_SLUG = $(basename "$REPO_ROOT")` (overwrites Phase 0 throwaway; uses the resolved `REPO_ROOT` from step 5, not the cwd-derived fallback that Phase 0 may have produced if cwd was inside the worktree)
   - `PLAN_FILE_PATH = $HOME/.ai-tpk/plans/{REPO_SLUG}/{SESSION_TS}-{SESSION_SLUG}.md`. Run `[ -f "$PLAN_FILE_PATH" ]`; record the result for the log line below. (Plan-file absence is informational, not fatal — investigative-pipeline trivial-fix sessions and resumed sessions that ended before Pathfinder ran will both lack a plan file.)
   - `PR_NUM` = read from the sidecar via `jq -r '.PR_NUM // empty'` and **capture as a tracked DM session variable** for the remainder of the window — retained exactly like `PLAN_FILE_PATH` above — while still being used in the log line below. Empty/absent if the sidecar has no `PR_NUM`.
   - `ISSUE_NUM` = read from the same already-open matched sidecar via `jq -r '.ISSUE_NUM // empty'` and **capture as a tracked DM session variable** named `ISSUE_NUM` (deliberately distinct from `SESSION_ISSUE_NUM`, the pre-worktree-creation upstream value from `/feature-issue` / `/feature --file-issue`, which has a different lifecycle). Empty/absent if the sidecar has no `ISSUE_NUM`.

     Only the Resume Subroutine reads the sidecar (steps 4-7 above). `/brief` never reads it and uses only DM conversation memory (see the `INTENT: brief` section above).
   - **Log to user:** "Resumed session: worktree `{WORKTREE_PATH}` on branch `{WORKTREE_BRANCH}`. Plan: `{PLAN_FILE_PATH}` (or `not found` if the file check failed). PR: `#{PR_NUM}` (or `not yet opened` if the field is absent). Send any follow-up message to continue — for example, 'continue', 'where were we?', or your next instruction. The Phase 0 re-entry guard is now warm and will hand off seamlessly." Stop and wait for the user's next free-form message.
