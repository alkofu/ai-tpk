# Completion Report Templates

These templates are referenced by `dungeonmaster.md` and command files. Each template is a verbatim markdown block — the DM must reproduce the template exactly, substituting only the `{placeholder}` values. Do not rearrange fields, rename labels, or omit lines (unless the template marks a line as conditional with "only when" or "omit if").

---

## Common Fields

These three fields appear at the end of Templates A, B, and C. Reproduce them verbatim, substituting placeholder values.

```
**Worktree:** `{WORKTREE_PATH}` on branch `{WORKTREE_BRANCH}` | skipped (no worktree)
**Token usage:** {input}k in / {output}k out / {cache_write}k cache-write / {cache_read}k cache-read | unavailable
**Next action:** {contextual directed-prompt suggestion, e.g., "Open a PR now? Reply /open-pr to proceed." or "Merge now? Reply /merge-pr to proceed."}
```

---

## Template A — Constructive (`/feature`)

Used for constructive pipeline sessions (e.g., sessions driven by `/feature`).

```
## Completion Report — Constructive

**Goal:** {one-sentence goal}

**Plan:** {plan file path} — {created | revised (N rounds)}
**Plan review:** Ruinor {verdict} | Specialists: {list with verdicts, or "none invoked"} | Trigger: {Ruinor recommendation | user flag | keyword detection | N/A}
**Execution:** {N}/{M} steps completed | Files changed: {count}
**Validation:** {outcome — e.g., "all plan steps completed and passed Ruinor review" | "N steps skipped — see Risks"}
**Implementation review:** Ruinor {verdict} | Specialists: {list with verdicts, or "none invoked"}
**Reservations logged:** {no | yes — file path — resolved | yes — file path — unresolved}
**Documentation:** {updated by Quill (Phase 5b meta-update) | produced by Quill (Phase 3 primary writer, documentation-primary plan) | skipped (no planning session)}

**Worktree:** `{WORKTREE_PATH}` on branch `{WORKTREE_BRANCH}` | skipped (no worktree)
**Token usage:** {input}k in / {output}k out / {cache_write}k cache-write / {cache_read}k cache-read | unavailable
**Next action:** {contextual directed-prompt suggestion, e.g., "Open a PR now? Reply /open-pr to proceed." or "Merge now? Reply /merge-pr to proceed."}

**Risks / follow-ups:**
- {item, or "None identified"}
```

---

## Template B — Investigative (`/bug`)

Used for investigative pipeline sessions (e.g., sessions driven by `/bug`). Extends Template A with investigation fields at the top. The `Plan`, `Plan review`, and related fields support "skipped (trivial fix)" variants when Tracebloom routes directly to Bitsmith.

```
## Completion Report — Investigative

**Symptom:** {user-reported symptom, one sentence}
**Investigation:** Tracebloom — {root cause summary, one sentence} | Verdict: {route to Pathfinder | trivial fix | inconclusive | no bug found}

**Goal:** {one-sentence goal, derived from investigation}

**Plan:** {plan file path} — {created | revised (N rounds)} | skipped (trivial fix)
**Plan review:** Ruinor {verdict} | Specialists: {list with verdicts, or "none invoked"} | skipped (trivial fix)
**Execution:** {N}/{M} steps completed | Files changed: {count}
**Validation:** {outcome — e.g., "all plan steps completed and passed Ruinor review" | "N steps skipped — see Risks"}
**Implementation review:** Ruinor {verdict} | Specialists: {list with verdicts, or "none invoked"}
**Reservations logged:** {no | yes — file path — resolved | yes — file path — unresolved}
**Documentation:** {updated by Quill (Phase 5b meta-update) | produced by Quill (Phase 3 primary writer, documentation-primary plan) | skipped (no planning session)}

**Worktree:** `{WORKTREE_PATH}` on branch `{WORKTREE_BRANCH}` | skipped (no worktree)
**Token usage:** {input}k in / {output}k out / {cache_write}k cache-write / {cache_read}k cache-read | unavailable
**Next action:** {contextual directed-prompt suggestion, e.g., "Open a PR now? Reply /open-pr to proceed." or "Merge now? Reply /merge-pr to proceed."}

**Risks / follow-ups:**
- {item, or "None identified"}
```

---

## Template C — Operational PR (`/open-pr`)

Used after a pull request is successfully created by `/open-pr`.

```
## Completion Report — PR Opened

**PR:** #{number} — {title}
**URL:** {PR URL}
**Branch:** `{branch}` -> `main`
**Status:** draft | ready
**Checks:** validate-before-pr {passed | failed}

**Worktree:** `{WORKTREE_PATH}` on branch `{WORKTREE_BRANCH}` | skipped (no worktree)
**Token usage:** {input}k in / {output}k out / {cache_write}k cache-write / {cache_read}k cache-read | unavailable
**Next action:** {contextual directed-prompt suggestion, e.g., "Open a PR now? Reply /open-pr to proceed." or "Merge now? Reply /merge-pr to proceed."}
```

---

## Template D — Post-Merge (`/merged`, `/merge-pr`)

Used after post-merge cleanup by `/merged` (whether standalone or chained from `/merge-pr`).

This template does not use the Common Fields block. The "Worktree" field is replaced by the more specific "Worktree removed" field, and "Next action" does not apply after a merge cleanup.

The `PR` and `Merge method` lines are conditional: include them only when `MERGED_PR_NUMBER` is present in session context (i.e., `/merged` was chained from `/merge-pr`). Omit both lines when `/merged` is run standalone.

The `Post-merge verification` line is always present. Use `none` when no merged PR had a `## Post-merge verification` section, no merged PR was found, or the PR lookup failed. Otherwise write one entry per PR that had a section, bottom first, joined by semicolons. Each entry is one of `#{N} run — {P} passed, {F} failed, {M} manual`, `#{N} listed`, `#{N} skipped`, or `#{N} deferred (not live)`. Example: `#11 run — 2 passed, 0 failed, 1 manual; #12 listed`.

```
## Completion Report — Post-Merge Cleanup

**PR:** #{MERGED_PR_NUMBER} — {MERGED_PR_TITLE}  ← only when MERGED_PR_NUMBER is present in session context; omit if standalone /merged
**Merge method:** squash  ← only when MERGED_PR_NUMBER is present in session context; omit if standalone /merged
**Worktree removed:** `{worktree-path}` | N/A
**Branch deleted:** `{branch}` | skipped (detached HEAD) | skipped (see warning)
**Current branch:** main (up to date)
**Plan files cleaned:** {list of deleted files} | none | skipped (no SESSION_TS)
**Post-merge verification:** none | {entry}[; {entry} …]

**Token usage:** {input}k in / {output}k out / {cache_write}k cache-write / {cache_read}k cache-read | unavailable
```

---

## Advisory Sessions (`INTENT: advisory`)

Advisory sessions use this simplified structure instead of Templates A through D.

- Question
- Agents consulted (list, or "None — answered directly")
- Answer summary (1-3 sentences)
- Sources (files, agent findings, or external references cited)
- Report saved: `{path}` (only when `--save-report` is active; omit this line otherwise)

When `--execute` is active, exactly one of the two bullets below appears, depending on which path fired (the paths are mutually exclusive).
- **Single-command path:** `Action: \`{command}\` — exit {N}` (only when `--execute` is active and the user confirmed; if the user rejected, write `Action: skipped — user did not confirm`; omit when`--execute` is not active). On non-zero exit, append stderr summary inline.
- **Multi-step path:** `Task delegated: {one-paragraph summary of what was done}` (only when `--execute` is active and the user typed `CONFIRM`; if the user did not type `CONFIRM`, write `Task: skipped — user did not confirm`; omit when `--execute` is not active or when the single-command path was taken). On any failures, append a bullet list under the summary, one bullet per failure, format `- {item identifier}: \`{command}\` — exit {N} — {first line of stderr}`. If Bitsmith returned a structured failure report (suspected prompt injection, three-strike escalation, or item-set-lock violation), append the failure report verbatim instead of the bullet list. If the post-completion`git status --porcelain` check returned non-empty, append a final line `Unexpected working-tree modifications detected: {porcelain output}` to the output.
