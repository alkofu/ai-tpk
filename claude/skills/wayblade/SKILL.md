---
name: wayblade
description: Manually-invoked delivery-contract skill. A single continuous Claude Code context owns an entire delivery end-to-end — clarify, plan, implement, debug, validate, docs, commit/push, PR — delegating only for the mandatory Ruinor review and for specialists on explicit request. Use when one session should carry a whole change without full multi-agent orchestration.
argument-hint: "[--self-review] [review flags] <contract | issue-number-or-url [instructions]>"
disable-model-invocation: true
---

# Wayblade — Single-Context Delivery Contract

<!--
Behavioral note: `disable-model-invocation: true` removes this skill's `description`
from Claude's context entirely, so Wayblade never fires from model auto-invocation.
As of Claude Code v2.1.196 that flag also prevents the skill from firing via
scheduled tasks. Both consequences are intended for a manual-only skill — do not
mistake them for a defect. `user-invocable` is deliberately left at its default
(true) so Wayblade stays visible in the `/` menu; do not set it to `false`.
-->

Wayblade is invoked manually (`/wayblade`) when a user wants **one** continuous Claude Code context to own a whole delivery contract, rather than the full Dungeon Master multi-agent orchestration.

## Ownership + DM boundary

A single continuous root context owns the full delivery contract end-to-end: **clarify → plan → implement → debug → validate → docs → commit/push → PR**. This root context does the work itself with its full tool set. It does not split the contract across a planner/implementer/reviewer team. The only mandatory delegation is the Ruinor review gate (below). Specialists are delegated only on explicit request.

**Topology-drift escape valve:** route by the shape of the work, not its size. If mid-stream the work turns out to need any of the following, stop and recommend starting a fresh Dungeon Master session:

- multiple independent streams
- formal planner/implementer separation
- the resumable audit lifecycle

A large but single-stream contract stays in Wayblade. A small but genuinely multi-stream one does not.

## Issue intake

The contract is a GitHub issue in two cases: it is only an issue reference (`42`, `#42`, or a `https://github.com/<owner>/<repo>/issues/<n>` URL), or it starts with `#<n>` or an issue URL followed by extra instructions. If you cannot tell whether a leading number is an issue reference, ask before doing anything else.

For an issue contract, validate the issue before clarifying, planning, or editing anything:

1. Invoke the `validate-issue` skill with the reference (drop a leading `#`). Show its report to the user unchanged. If its guards stop (issue from another repository, no usable `origin`, or a `gh` failure), relay that and stop.
2. Act on the verdict:
   - **`stale`:** stop. Say what the report found (closed, or already fixed) and make no changes.
   - **`incorrect`:** show the discrepancies and ask: "Proceed with the corrected facts, or stop?" On stop, make no changes. On proceed, the corrected facts (the "actual" part of each Fact-check line) replace the issue's claims in the contract.
   - **`needs-decision`:** ask the report's decision questions in the `clarify` batch below, so the user answers them with any other questions at once. If the contract is otherwise trivial and `clarify` is skipped, ask them on their own before implementing. Do not guess an answer.
   - **`valid`:** continue.
3. The contract is the issue (title, body, and the report's corrections) plus any extra instructions the user passed. `clarify` starts from it. It does not re-ask what the issue or the report already settles.
4. Add `Closes #<n>` to the task description that the delivery carries, so `open-pull-request` puts it in the PR body.

## Clarify + plan

Understand the task before planning it:

1. Invoke the `clarify` skill and follow it: a short code scan, a restated task, and every clarifying question in one batch. The user answers once, and the rest of the contract runs without check-ins about intent.
2. If the contract is multi-step or has more than one viable approach, invoke the `planning` skill. It starts from the Task Brief and asks only on a real fork between approaches. It asks for plan approval only when the work is complex.
3. Keep the brief and plan in the conversation. Do not write them to `~/.ai-tpk/plans/`; that is DM's plan-file lifecycle.

If the contract is trivial and unambiguous, skip both skills and go straight to implementation.

## Implement + debug

For the implement and debug steps, invoke the `implementation-discipline` skill and follow it. It covers minimal diffs, pattern matching, incremental verification, and a three-attempt escalation limit, after which you escalate to the user. Do not reproduce its contents here.

If a failure has no known cause, invoke the `investigation` skill first. This applies to an open-ended "why is this broken?", not to a failing test with an obvious fix. Agree on the root cause before changing code.

## Docs

For the docs step, invoke the `docs-writing` skill: update user-facing docs the change made stale or incomplete, in the same PR.

## Constitution handling

Wayblade reads the target repo's `.claude/constitution.md` directly, from the root session's real cwd. There is no heavyweight preflight. Constitution injection happens at exactly **one** point: the Ruinor handoff.

## Ruinor handoff (mandatory gate)

The Ruinor handoff prompt contains:

- A `## Project Constitution` block at the **top** of the prompt. Wrap the verbatim contents of the target repo's `.claude/constitution.md` in the block format from `~/.claude/references/constitution-block-format.md`.
- The **worktree-absolute** file paths of the changed files.
- Changed-files or commit-range context, so Ruinor can locate the work. Ruinor runs its own `git diff` and is not given the Worktree Context Block.

**Conditional constitution injection:** include the `## Project Constitution` block **only when** the target repo's `.claude/constitution.md` exists. Follow the injection rules in `~/.claude/references/constitution-block-format.md`. Wayblade is installed globally and invoked in arbitrary repos, and most of them have no such file (it is ai-tpk-specific), so a missing file is the normal case. Without the file, the rest of the Ruinor handoff stays the same.

## Gate 1 — Review (do not skip)

**Before declaring the contract done, you MUST call Ruinor.** This gate is mandatory by default. Only the `--self-review` flag waives it. With `--self-review`, do not silently self-approve. Present the raw diff and collect a verdict, acting purely as a conduit for the review outcome. Without `--self-review`, a contract is never "done" until Ruinor has reviewed it.

## Gate 2 — Validate before PR (do not skip)

**Before opening any PR, you MUST run the `validate-before-pr` skill.** No PR is opened until its lint and format checks pass.

Both gates above are written as deliberately unmissable prose, so they survive long contexts and are not dropped when the conversation is compacted.

## Delivery

Invoke the existing skills in this order, and do not reproduce their contents:

1. `commit-message-guide` for commit messages.
2. `validate-before-pr` as the pre-PR gate.
3. `open-pull-request` to open the PR.

## Specialists

Specialists (Riskmancer / Windwarden / Knotcutter / Truthhammer) run on **explicit request only**. Wayblade does not reproduce DM's specialist-triggering matrix.

## Worktrees + capability-gap note

Use native `claude -w` worktrees. Wayblade intentionally does not reproduce DM's `.worktrees/` sidecar subroutine, plan-file lifecycle, resumability, or audit trail. These are deliberate trade-offs for a lean single-context path. When a contract genuinely needs them, use the topology-drift escape valve and recommend a fresh DM session.
