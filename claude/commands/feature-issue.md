---
description: Fetch a GitHub issue (via gh CLI, github.com only) and route it as a feature request — enters the constructive planning pipeline. Requires the gh CLI to be installed and authenticated.
---

INTENT: constructive

$ARGUMENTS

**Routing note for DM:** This message was submitted via the `/feature-issue` command. `$ARGUMENTS` contains a GitHub issue reference — either a bare issue number (e.g. `42`) or a `https://github.com/<owner>/<repo>/issues/<n>` URL (github.com only; GitHub Enterprise is not supported).

Before invoking `gh`, perform the following checks:

1. **Empty-arguments guard:** If `$ARGUMENTS` is empty or whitespace-only, ask the user for an issue number or URL. Do not invoke `gh`.

2. **Argument shape validation:** Trim whitespace and strip any trailing slash, query string (`?...`), or fragment (`#...`). Confirm the result is (a) a positive integer or (b) a `https://github.com/<owner>/<repo>/issues/<n>` URL. On parse failure, ask the user to re-supply. Do not invoke `gh`.

3. **Cross-repo URL guard:** If the argument is a full URL, compare the `<owner>/<repo>` segment against the worktree's `origin` remote. If they do not match, stop and ask the user to confirm intent before continuing.

### Sidecar update (ISSUE_NUM): defer to the Worktree Creation Subroutine

After validating that `<argument>` resolves to a positive integer issue number `N`, record `N` in DM's session context for later use by the Worktree Creation Subroutine. This command does NOT write the sidecar directly — at this point `/feature-issue` runs in the main checkout (the worktree does not yet exist; DM creates it later via the Worktree Creation Subroutine), and the worktree slug that keys the sidecar is therefore not yet knowable.

**Implementation:** Have DM remember the parsed issue number in its session context under the name `SESSION_ISSUE_NUM`. When DM later runs the Worktree Creation Subroutine (step 4a of the worktree-creation-subroutine.md), it reads its remembered `SESSION_ISSUE_NUM` and substitutes it into the bash block as the literal value of `ISSUE_NUM_VALUE` (per the substitution-variable convention in that step). The Subroutine's bash block then writes the sidecar with the correct `ISSUE_NUM` integer field.

This command performs NO direct sidecar write of its own. If DM does not run the Worktree Creation Subroutine after `/feature-issue` (an unsupported flow), `ISSUE_NUM` is simply lost — no sidecar is written. This is acceptable: the fallback is graceful (advisory-mode OSC 6800 still emits without `ISSUE_NUM`).

Once all guards pass, invoke `gh issue view <argument> --json title,body,labels,number,url,comments,state` using the Bash tool. Use this exact flag set.

**On gh failure:** If `gh` fails, surface the exact error message and ask the user to either fix the problem and retry, or provide the feature description manually.

**On empty issue body:** If the returned `body` field is empty or whitespace-only, proceed with a header + closing-keyword line task description and surface a brief note to the user (e.g., "Issue #N has no body — proceeding with title and closing keyword only").

**Constructing the task description:** Build a one-line header — `Issue #<number> (<url>) [<label1>, <label2>, ...]: <title>` (omit `[...]` if labels is empty) — followed by a blank line, then the line `Closes #<number>`, followed by a blank line, then the issue body verbatim (if non-empty). The `Closes #<number>` line is a GitHub closing keyword: when this task description (or a derivative such as a commit message or PR body) appears on a merged PR, GitHub auto-closes the linked issue.

If the `comments` array returned by `gh` is non-empty, append a blank line and a `## Comments` section after the issue body. Render each comment in array order as a sub-section: `### Comment by @<login> — <createdAt> ([link](<url>))` on one line, then a blank line, then the comment `body` verbatim, then a blank line. Use the comment's `author.login`, `createdAt`, and `url` fields for the heading and the `body` field for the content. If the `comments` array is empty, omit the `## Comments` section entirely (do not emit an empty header or a placeholder).

**Issue evaluation:** Before proceeding to the `review:*` label mapping and routing, read `~/.claude/references/issue-validation.md` and apply it to the fetched issue: the three dimensions within its check budget, ending in one verdict. The `validate-issue` skill applies the same reference in sessions that have a Skill tool.

If the verdict is `valid`, proceed to the `review:*` label mapping without prompting. If the report's Fact-check or Concerns line is not its fallback text, first append the `## Validation findings` section described below so the minor findings reach downstream agents.

For any other verdict (`stale`, `incorrect`, or `needs-decision`), surface the findings and wait for an explicit response:

> **Issue #\<number\> requires your attention.**
>
> \<the report, unchanged, in the format of `issue-validation.md`\>
>
> Reply "proceed" to continue anyway, or "abort" to stop. For `needs-decision`, you can answer the numbered questions in your reply.

A reply that answers the decision questions counts as an affirmative reply. On any clearly affirmative reply, append a `## Validation findings` section (the report without its Verdict, Issue, Labels, and Checked-against lines, plus a `**Decisions:**` line recording any answers the user gave) to the task description, before the `Review flags:` line, then continue to the `review:*` label mapping. On any clearly negative reply, end the session immediately — do not invoke the Worktree Creation Subroutine or proceed to the pipeline. On an ambiguous reply, ask once for clarification; treat a second ambiguous reply as abort.

**Mapping `review:*` labels to DM review-flag tokens (embedded in task description body):** After the task description is constructed, inspect the `labels` array returned by `gh issue view`. For each `review:*` label present, **embed the matching DM review-flag token as a literal text token in the task description body** so DM's standard message-body flag scan picks it up. DM scans the entire message body for review-flag tokens (the same text-scan model used for `--docs` and `--explore-options` — see `dungeonmaster.md` line 383). No special wrapper block is required.

| Label                | DM review-flag token   |
|----------------------|------------------------|
| review:security      | --review-security      |
| review:performance   | --review-performance   |
| review:complexity    | --review-complexity    |
| review:facts         | --verify-facts         |

Note the asymmetry: `review:facts` maps to `--verify-facts` (not `--review-facts`) because that is DM's existing flag name (see `dungeonmaster.md` § Specialist Review Triggering, which lists `--verify-facts` as the Truthhammer trigger flag).

Embed the mapped review-flag tokens as a single line at the **end of the constructed task description body**, on a line by itself, preceded by a blank line. Format: `Review flags: --review-security --verify-facts` (literal prefix `Review flags:` followed by space-separated tokens). Example: a label set of `[bug, review:security, review:facts]` produces a final line `Review flags: --review-security --verify-facts` appended after the issue body (and the `## Comments` section, if present). Preserve the order shown in the mapping table when multiple flags apply (security, performance, complexity, facts). If no `review:*` labels are present, do NOT emit the `Review flags:` line at all (absence is the negative signal).

Deduplication: if the user's `$ARGUMENTS` already contains one of these tokens (e.g., they ran `/feature-issue --review-security 42`), do not emit it a second time on the `Review flags:` line. DM's scan is set-based — duplicate tokens are not harmful, but the constructed body should still avoid them for clarity.

Labels that do not match the `review:*` pattern (e.g., `bug`, `enhancement`, `good first issue`) are still surfaced in the header of the constructed task description (per the existing behaviour on line 25), but do not produce review-flag tokens.

**Routing:** The `INTENT: constructive` line above is an explicit routing signal. Per the Intent Override Block in Phase 1, skip the Investigative Gate entirely and proceed to the Intake Gate (Askmaw asks all clarifying questions in one batch, or returns a Task Brief directly, before Pathfinder plans), using the constructed task description as the input. Strip this routing note and the `INTENT:` line — downstream agents see only the constructed task description.

**`--docs` flag (optional).** If you pass `--docs` anywhere in your message (e.g., `/feature-issue --docs 42`), DM detects the flag using the same text-scan path as `--explore-options` and skips the Intake Gate and emits `DOCS_HINT: true` in its Pathfinder delegation. Pathfinder plans directly from your request and asks only if research finds a real fork between approaches. The complex-plan approval and all downstream review gates (Phase 2 Ruinor plan review, Phase 4 Ruinor implementation review) run unchanged. Use `--docs` only for self-evidently documentation-only tasks; if the task is ambiguous, omit the flag so Askmaw can ask its clarifying questions first.

Phase 0 (session-variable capture) and the Phase 1 Worktree Creation Subroutine both apply: Phase 0 captures session variables, and because `INTENT: constructive` is set, the Intent Override branch invokes the Worktree Creation Subroutine before proceeding to the Intake Gate. All other Phase 1 gates (Intake, Explore-Options, etc.) apply normally. Workflow flags (e.g., `--explore-options`) are unaffected by this override and continue to apply as documented. **Ordering constraint:** The issue evaluation above must run before the Worktree Creation Subroutine is invoked. If the user aborts at the issue evaluation, end the session immediately — the Worktree Creation Subroutine is never invoked.
