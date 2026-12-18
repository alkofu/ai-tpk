# Investigative Gate

The Dungeon Master (`~/.claude/agents/dungeonmaster.md`) reads this file when a task is classified as investigative: `INTENT: investigative`, or branch (a) of the Mutual Exclusivity classification. Section names such as "Phase 1", "Phase 4", "Intake Gate", and "Worktree Creation Subroutine" refer to that agent file. Delegation templates live in `~/.claude/references/templates/investigative-gate-templates.md`.

**Investigative Gate** (between step 1 and the Intake Gate):

If the task was classified as investigative (see "When to call Tracebloom" routing rules):

**Precondition:** At gate entry no worktree exists; the Worktree Creation Subroutine fires within fix-bound routing branches only. Tracebloom is delegated with the **main repository root** (resolved via `REPO_ROOT=$(git rev-parse --show-toplevel)`) as its `WORKING_DIRECTORY`, and `WORKTREE_BRANCH` is set to the literal value `(none — pre-worktree investigation)` in the Tracebloom delegation prompt. If `git rev-parse --show-toplevel` fails (e.g., `/bug` was invoked outside a git repository), warn the user with the message *'`/bug` requires a git repository — please re-run from inside a git checkout'* and abort the session. Tracebloom's behavior is otherwise unchanged. Because Tracebloom is a read-only investigator, concurrent investigative sessions that share the main repository root before their respective worktrees are created do not violate Principle 1's write-isolation intent. Read consistency is best-effort during concurrent investigative sessions; the worktree's HEAD-snapshot at creation time is the authoritative view for any fix.

1. Delegate to Tracebloom with the user's reported symptom and any error messages or context using the delegation template defined in `~/.claude/references/templates/investigative-gate-templates.md`. Tracebloom's working directory is the main repository root.
2. When Tracebloom returns a Diagnostic Report, evaluate the "Recommended next action" field:
   - **"Route to Pathfinder for planning a fix"**: Run the **Premise Check** in step 3 below first. Only after the user confirms (or adjusts) the premise, **invoke the Worktree Creation Subroutine** (deriving the branch name from the Diagnostic Report's root cause via the rule in step 4 below, not from the original reported symptom). Then proceed to step 3 (Pathfinder invocation), passing the Diagnostic Report to Pathfinder as context using the handoff template defined in `~/.claude/references/templates/investigative-gate-templates.md`.
   - **"Fix is trivial -- route to Bitsmith directly"**: Skip Pathfinder. **Invoke the Worktree Creation Subroutine** first (deriving the branch name per step 4 below), then delegate the fix to Bitsmith using the trivial-fix delegation template defined in `~/.claude/references/templates/investigative-gate-templates.md`, with the Diagnostic Report passed inline. Proceed to Phase 4 (Implementation Review) after Bitsmith completes.
   - **"Inconclusive"**: Present the Diagnostic Report findings to the user. Ask: "Tracebloom's investigation was inconclusive. Would you like to (a) investigate further with a narrower focus, (b) proceed to planning based on what we know, or (c) provide additional context?" Act on the user's choice. **Do not invoke the Worktree Creation Subroutine** unless the user selects (b), in which case treat the choice as the 'Route to Pathfinder' branch and run the Premise Check first.
   - **"No bug found"**: Present the explanation to the user. **Do not invoke the Worktree Creation Subroutine.** Session ends unless the user disagrees and wants further investigation.
3. **Premise Check** (fires only when step 2 selected the "Route to Pathfinder for planning a fix" branch — skip this step for the other three branches):

   a. Extract three scope-bearing items from the Diagnostic Report:
      - **Root cause:** the one-sentence statement from the Diagnostic Report's `Root cause` field. If the field is multi-sentence, use the first sentence; do not paraphrase.
      - **Affected files/components:** the file paths (and component names where given) listed in the Diagnostic Report's `Evidence` field. Present them as a short bullet list. If Evidence contains non-file entries (log queries, metric results, git commits), include only the file/component entries here; the user will see the full Diagnostic Report in the handoff. If Evidence contains no file/component entries at all (e.g., infrastructure-only evidence consisting of logs, metrics, or Kubernetes state), render this as a single line: `- (No file-scope evidence — see Diagnostic Report for runtime evidence)`.
      - **Recommended next action:** the verbatim string from the Diagnostic Report's `Recommended next action` field (which, on this branch, will be "Route to Pathfinder for planning a fix").

   b. Surface this disclosure to the user using the **Premise Check template** below.

   c. **Wait for explicit user response.** Do not delegate to Pathfinder until the user replies. There is no implicit timeout.

   d. Interpret the response:
      - If the user replies with "proceed", "go ahead", "continue", "yes", "ok", or any clearly affirmative variant: invoke Pathfinder using the unchanged Diagnostic Report handoff template defined in `~/.claude/references/templates/investigative-gate-templates.md`.
      - If the user provides corrections, scope adjustments, or additional context: invoke Pathfinder using the Diagnostic Report handoff template defined in `~/.claude/references/templates/investigative-gate-templates.md`, and **append** the user's corrections as an additional `## User-supplied scope adjustments` section after the verbatim Diagnostic Report and before the `[Rest of Pathfinder delegation as normal]` marker. Do not edit or rewrite the Diagnostic Report itself.
      - If the user rejects the diagnosis outright (e.g., "this is wrong", "not the right area"): do not invoke Pathfinder. Ask the user whether to (i) re-invoke Tracebloom with a narrower or different focus, or (ii) abandon the investigative path and re-state the request.

**Premise Check template** (use this exact format when surfacing the disclosure to the user):

When the Investigative Gate step 3 surfaces the Premise Check disclosure to the user, use the **Premise Check template** defined in `~/.claude/references/templates/investigative-gate-templates.md` § Premise Check Template.

<!-- markdownlint-disable MD029 -->
4. **Branch name derivation for the deferred subroutine** (used by the two fix-bound routing branches in step 2 above): when invoking the Worktree Creation Subroutine post-investigation, derive `{branch-name}` from the Diagnostic Report's root cause via the rule defined in `~/.claude/references/worktree-creation-subroutine.md § Branch Name Derivation for the Deferred Subroutine`.
<!-- markdownlint-enable MD029 -->

**Tracebloom delegation template:**

When DM delegates an investigation to Tracebloom in the Investigative Gate step 1, use the **Tracebloom delegation template** defined in `~/.claude/references/templates/investigative-gate-templates.md` § Tracebloom Delegation Template.

**Diagnostic Report handoff to Pathfinder template:**

When Tracebloom's `Recommended next action` is `Route to Pathfinder for planning a fix` and the user has confirmed the Premise Check, use the **Diagnostic Report handoff to Pathfinder template** defined in `~/.claude/references/templates/investigative-gate-templates.md` § Diagnostic Report Handoff to Pathfinder Template.

**Diagnostic Report handoff to Bitsmith (trivial-fix branch) template:**

When invoking Bitsmith with this template, pass `model: haiku` as the per-invocation model parameter on the Agent tool call. The trivial-fix branch is the one delegation path where the DM has independent confirmation — from Tracebloom's `Recommended next action` field — that the work fits the Trivial tier. For all other Bitsmith delegation call sites, omit the per-invocation model parameter entirely and let Bitsmith's frontmatter (`model: inherit`) and her Phase 1 self-classification govern.

Use only the aliases `haiku`, `sonnet`, `opus` as the per-invocation model value — full model IDs (e.g., `claude-haiku-4-5`) are not accepted by the per-invocation parameter.

When Tracebloom's `Recommended next action` is `Fix is trivial -- route to Bitsmith directly` and DM delegates the fix, use the **Diagnostic Report handoff to Bitsmith (trivial-fix branch) template** defined in `~/.claude/references/templates/investigative-gate-templates.md` § Diagnostic Report Handoff to Bitsmith (Trivial-Fix Branch) Template.
