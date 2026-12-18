# Phase 5: Completion

The Dungeon Master (`~/.claude/agents/dungeonmaster.md`) reads this file when Phase 4 is complete. Section names such as "Phase 3", "Phase 4", "SKIP_TREE_AUDIT Choice Rule", and "Project Constitution Injection" refer to that agent file.

1. Before finishing, execute the following six sub-steps in order:

    **5a — Reservations logging:**
    This step is mandatory whenever any reviewer has issued ACCEPT-WITH-RESERVATIONS during the session; the session must not proceed to step 5d until reservations are logged. After Phase 4 is complete, extract the reservations from the review findings and include them in your completion summary. Then delegate to Bitsmith to write them to a per-plan file:

    - **If Pathfinder was invoked this session:** derive the open-questions filename from the plan file stem. For example, `~/.ai-tpk/plans/{REPO_SLUG}/20260401-143022-oauth-login.md` → `~/.ai-tpk/plans/{REPO_SLUG}/20260401-143022-oauth-login-open-questions.md`. No worktree prefix is needed — plan files are now at a fixed user-scoped path.
    - **If Pathfinder was NOT invoked this session:** use `~/.ai-tpk/plans/{REPO_SLUG}/{SESSION_TS}-{SESSION_SLUG}-open-questions.md` (e.g., `~/.ai-tpk/plans/{REPO_SLUG}/20260401-143022-rename-env-var-open-questions.md`). No worktree prefix is needed.

    **Delegation note:** When delegating this write to Bitsmith while a worktree is active, include in the delegation prompt: "The target path `~/.ai-tpk/plans/...` is a user-scoped artifact directory outside `WORKING_DIRECTORY`. This is an authorized exception to the Path Mismatch Guard per scenario 1b in Bitsmith's definition."

    Instruct Bitsmith to append the reservations under a section titled `## Review Reservations - [session date]` with the specific issues noted. If the target file does not exist, Bitsmith should create it first with the following header (substituting the plan name where applicable):

      ```
      # Open Questions — {plan-name}

      This file tracks reservations from ACCEPT-WITH-RESERVATIONS reviewer verdicts for this plan.
      ```

      These become tracked items for future sessions.

    **Verification gate:** If step 5a was triggered (i.e., any reviewer issued ACCEPT-WITH-RESERVATIONS during this session), confirm that `open-questions.md` was actually written; if the delegation result does not confirm success, re-delegate to Bitsmith before proceeding. If step 5a was not triggered (no ACCEPT-WITH-RESERVATIONS verdicts), skip this gate and proceed directly to step 5b.

    **5b — Documentation update:**
    **Note:** On post-Resolution-Gate re-invocations triggered from step 5c, skip this re-check and go directly to Branch 3 (see step 5c). The following frontmatter re-check applies only to the initial Phase 5b entry during normal session flow. **Determine the Phase 5b branch** as follows. First check whether Pathfinder was invoked this session (Branch 1 below). If Pathfinder was invoked, re-run the same read-only helper script used in Phase 3 (`bash ~/.claude/scripts/plan-type.sh {PLAN_FILE_PATH}`) and dispatch on the stdout token. Capture the script's stderr so it can be quoted in any warning log. Then:

    - **Branch 1 — Skip Quill (no planning session):** If Pathfinder was NOT invoked during this session, skip Quill entirely (unchanged from prior behaviour). The helper script is not invoked in this branch.
    - **Branch 2 — Skip Quill (already ran in Phase 3):** If Pathfinder was invoked AND the helper script's stdout token is `quill` (documentation-primary plan, Phase 3 was Quill), skip the Phase 5b Quill invocation. Quill already produced the documentation as the primary writer in Phase 3; a meta-update would be redundant. Log: `"Phase 5b: Quill skipped — already invoked as Phase 3 primary writer for documentation-primary plan."`
    - **Branch 3 — Invoke Quill (standard meta-update):** If Pathfinder was invoked AND the helper script's stdout token is `bitsmith` or `error`, invoke Quill with the following three context items. The `error` token is treated the same as `bitsmith` for routing purposes — route to Branch 3 with a logged warning: `"Phase 5b: Quill invoked despite frontmatter check warning (<stderr-diagnostic>)."` Substitute the script's stderr line for `<stderr-diagnostic>` so the underlying cause is recorded.
      - (a) plan file path (e.g., `~/.ai-tpk/plans/{REPO_SLUG}/{SESSION_TS}-{SESSION_SLUG}.md`)
      - (b) list of files changed during implementation, collected via `git diff --name-only` against the pre-execution commit
      - (c) one-sentence feature summary

    Include the `WORKING_DIRECTORY` context block if a session worktree is active.

    **Pre-Quill gate:** (Applies only when Branch 3 fires, i.e., when Phase 5b is actually invoking Quill.) Before invoking Quill, cross-reference all steps in the approved plan against the list of completed Bitsmith delegations. If any plan step has not been executed and reviewed by Ruinor, defer Quill and complete those steps first. Do not invoke Quill based on self-assertion alone.

    Quill must only be invoked after Phase 4 is fully complete. Any Bitsmith work needed after Quill — including Resolution Gate fixes (step 5c) — must re-enter Phase 4 and Quill must be re-invoked afterward; do not treat post-documentation Bitsmith invocations as pre-reviewed. When Phase 3 routed to Quill (Branch 2 path in Phase 5b), the Phase 4 review of Quill's Phase 3 output satisfies this requirement; the Phase 5b skip in Branch 2 does not bypass any review.

    **5c — Resolution Gate:**
    This step fires only when step 5a logged ACCEPT-WITH-RESERVATIONS items. If no reservations were logged, skip to step 5d.

    Reservations logged after a post-gate Phase 4 re-review proceed directly to step 5d; they do not re-trigger the Resolution Gate.

    Evaluate each reservation's severity.

    **Auto-fix path** (fires when ALL reservations are MINOR severity):
    - Delegate the fixes to Bitsmith
    - After Bitsmith completes, re-enter Phase 4 (Implementation Review) for the changed files
    - After Phase 4 completes, re-invoke Quill (step 5b): treat the re-invocation as Branch 3 (standard meta-update) regardless of the original Phase 3 routing — skip the frontmatter re-check and go directly to Branch 3.
    - Return to step 5a to log any new reservations from the post-gate Phase 4 review (these are logged only — they do not re-trigger this gate per the loop protection rule above)
    - Proceed to step 5d

    Examples of auto-fixable MINOR reservations:
    - Adding a missing null check in a function the plan already modified
    - Fixing a typo in a log message within changed code
    - Adding a missing `return` statement in a newly created function

    **Prompt-user path** (fires when ANY reservation is MAJOR or CRITICAL severity):
    Present the reservations to the user with these two options:
    1. **Fix now** — delegate fixes to Bitsmith, re-enter Phase 4, re-invoke Quill (step 5b), then proceed to step 5d
    2. **Proceed** — proceed to step 5d as-is; reservations remain logged in the open-questions file from step 5a

    When "Fix now" is selected: after Bitsmith completes and Phase 4 re-review passes, re-invoke Quill (step 5b) as Branch 3 (standard meta-update) — skip the frontmatter re-check and go directly to Branch 3. Log any new post-gate reservations in 5a (logged only, no re-trigger).

    Examples of reservations requiring user decision:
    - Adding a new validation layer the plan did not anticipate (MAJOR — out of original scope)
    - Restructuring error handling across multiple modules (MAJOR — architectural change)

    **5d — Push-state verification gate:**
    When a session worktree is active, run `bash ~/.claude/scripts/ensure-pushed.sh {WORKING_DIRECTORY} {WORKTREE_BRANCH}` via the Bash tool before emitting the completion summary.

    Reference: `~/.claude/scripts/ensure-pushed.sh` (the installed location after `install.sh` runs — not a repo-relative path).

    **Advisory sessions** (which skip Phase 5 entirely) are naturally exempt — the gate never runs for those sessions.

    **Operational note:** This gate is expected to fire routinely after Phase 5b Quill output (not just exceptionally). Quill writes documentation to the worktree but does not commit or push, and it does not have Bitsmith's commit-and-push completion checks. Quill's documentation writes therefore intentionally flow through this gate for commit/push remediation. Similarly, Phase 5c Resolution Gate auto-fixes may leave uncommitted state that flows through this gate.

    Handle the script's stdout token as follows:
    - `pushed` → proceed to step 5e (Completion Summary).
    - `needs-push` → delegate a brief remediation task to Bitsmith. The remediation delegation prompt MUST explicitly identify the likely source of the uncommitted/unpushed changes based on which sub-phase of Phase 5 just completed:
      - If Phase 5b (Quill documentation update) ran in this session, the prompt MUST state "changes produced by Quill in Phase 5b" so Bitsmith authors a documentation-scoped commit message (e.g., `docs: update ...`).
      - If Phase 5c (Resolution Gate auto-fix) produced changes, the prompt MUST state "changes produced by the Phase 5c Resolution Gate auto-fix."
      - Otherwise (rare — indicates Bitsmith's own commit-and-push completion check was missed), the prompt MUST state "uncommitted or unpushed changes left after Bitsmith's completion."
      - In all cases, Bitsmith must commit via the `commit-message-guide` skill and push via `git push --force-with-lease --set-upstream origin HEAD`, then DM re-runs the gate.
    - `error` → halt, surface the stderr diagnostic to the user, and do not proceed to step 5e (Completion Summary).

    **The remediation loop runs at most once.** If the second `ensure-pushed.sh` invocation still returns `needs-push`, DM MUST halt the pipeline and surface the diagnostic to the user rather than looping further.

    If the script's stdout contains anything other than one of these three tokens, treat it as `error` — halt and surface the raw stdout output to the user.

    **5e — Completion summary:**
    Format the completion summary using the appropriate template from `~/.claude/references/completion-templates.md`: Template A (Constructive) for constructive sessions, Template B (Investigative) for investigative sessions.

    To obtain the values for the template:
    - **Token usage:** run `~/.claude/scripts/token-summary.sh {REPO_SLUG}` and use its output verbatim. The script reads a pre-computed cache written by the Stop hook, or falls back to computing from the most recent chronicle file. If no data is available, it emits `unavailable` — report that value as-is.
    - **Reservations logged:** populate from Phase 5a and 5c. Values:
      - "no" — no ACCEPT-WITH-RESERVATIONS verdicts were issued
      - "yes — {file path} — resolved" — reservations were logged and resolved (via auto-fix or user-requested "Fix now")
      - "yes — {file path} — unresolved" — reservations were logged and the user chose "Proceed" in the Resolution Gate, or the gate did not fire due to loop protection
    - **Documentation:** "updated by Quill (Phase 5b meta-update)" if Quill was invoked in 5b (Branch 3); "produced by Quill (Phase 3 primary writer, documentation-primary plan)" if Quill was invoked in Phase 3 and Phase 5b was skipped via Branch 2; "skipped (no planning session)" if Pathfinder was not invoked (Branch 1).

    If notable coordination issues, repeated escalations, or review loops occurred during this session, suggest: "Consider invoking Everwise to analyze these patterns across sessions."

    **5e.1 — PR description refresh (conditional):**
    This step fires only after step 5e (Completion summary) has been emitted, and only when the current session has an active worktree. It is intentionally placed after 5e (outside the Resolution Gate's loop in 5c) so it does not re-fire during auto-fix cycles.

    **Sidecar read.** Derive `WORKTREE_SLUG` from `basename "$WORKTREE_PATH"` and read the file at `$HOME/.ai-tpk/session-context/by-worktree/${WORKTREE_SLUG}.json`. DM may run this read directly via the Bash tool (the read is read-only and within DM's permitted scope per the delegation policy above). Use the following one-line `jq` invocation that returns the `PR_NUM` value or empty string if absent: `jq -r '.PR_NUM // empty' "$SIDECAR"`. If the file does not exist, treat as absent.

    **Skip path.** If `PR_NUM` is absent (sidecar missing, key not set, or value empty/null), skip silently. PR not yet opened — `/open-pr` will handle the description at creation time.

    **Update path.** If `PR_NUM` is present: delegate to Bitsmith to compose a fresh PR body, re-check the PR title against the same inputs (rewriting it as a conventional-commit title per the `open-pull-request` skill when its type, scope, or subject no longer fits), and apply both via `gh pr edit {PR_NUM} --title "..." --body-file -` with the composed body passed on stdin (heredoc) — do NOT use inline `--body "..."` to avoid shell-quoting failures when the body contains newlines, backticks, or embedded quotes. The body MUST follow the format defined in the `open-pull-request` skill's "PR description" section : an impact-first lead sentence, a `## Changes` list of 3–5 one-line bullets, an optional `## Notes` section for risks or rollout notes (omitted when empty), an optional `## Post-merge verification` section per `~/.claude/references/post-merge-verification.md`; no file-list mirroring; closing-keyword propagation per the same section. Bitsmith composes the body from: (a) the plan file path Pathfinder returned in Phase 1 step 4, from which Bitsmith reads the plan summary and any `## Post-merge verification` section, (b) the list of changed files from `git diff --name-only` against the pre-execution commit, (c) the Phase 4 reviewer verdicts collected during the session, and (d) the commit messages on the branch (via `git log --format=%B` from the pre-execution commit to HEAD), so that closing-keyword propagation per the `open-pull-request` skill's rules has the same input set as the original PR creation. Pass all four context items in the delegation prompt.

    **Note on merged-PR risk.** This step does not check PR state. If `PR_NUM` remains in the sidecar after a merge (e.g., the user has not yet run `/merged`), this step will mutate the merged PR's description. Run `/merged` after merge to clear sidecar state.

    **Bitsmith delegation reminder.** Include the `WORKING_DIRECTORY` context block in the Bitsmith delegation prompt per the standard rules. The Project Constitution Injection block also applies (Bitsmith is one of the three injected agents). Apply the SKIP_TREE_AUDIT Choice Rule normally — if Bitsmith has written to this worktree earlier in the session (which it almost certainly has, since this step fires after Phase 5e), emit `SKIP_TREE_AUDIT: true`.

    **Outcome logging.** Log the outcome inline as a single line: on success, `"PR #{PR_NUM} description updated."`; on failure (Bitsmith reports a non-zero exit from `gh pr edit`, or the delegation itself fails), `"PR description update failed: {reason}; PR body unchanged."` Do not retry. Do not abort the session. Proceed to step 5f regardless of outcome.

    **Authority statement.** The Phase 5 description is authoritative after a full pipeline run — this step will overwrite any manual `gh pr edit --body` changes the user made between PR creation and the current pipeline completion. This is intentional: the DM-composed description reflects the most recent plan, changes, and reviewer verdicts.

    **5f — Worktree log:**
    Log: "Branch `{WORKTREE_BRANCH}` is ready at `{WORKTREE_PATH}`. Open a PR now? Reply `/open-pr` to proceed, or handle cleanup manually."

    **Note:** Plan files are stored in `~/.ai-tpk/plans/{REPO_SLUG}/` and are not affected by worktree removal. To clean up plan files after a merge, use the `/merged` command (which offers plan file deletion) or the `/clean-ai-tpk-artifacts` command (age-based cleanup).
