---
name: task-observer
user-invocable: false
description: >
  Capture lightweight observations about friction, surprises, or repeated mistakes during a
  Claude Code session, so they can be reviewed later and turned into skill improvements. Use
  whenever you notice a pattern worth remembering — confusing instructions in a skill, a
  workaround you had to invent, a step that should be automated, or behaviour that contradicted
  a skill's guidance. Always log when you correct yourself or the user corrects you on something
  a skill should have prevented.
---

# Task-Observer Skill

## Purpose

This skill captures small, structured observations during a session so that recurring friction
surfaces during a later review and can be turned into skill improvements. Pending observations
are processed by `/review-observations`; do not edit skills from this skill.

## When to log

- You hit friction caused by an instruction in a skill that was unclear, contradictory, or missing.
- You worked around something a skill should have handled.
- You or the user noticed the same problem you noticed before.
- A skill's guidance contradicted what actually worked.
- You corrected yourself, or the user corrected you, on something a skill could have prevented.

## When NOT to log

- The same observation has already been written this session — do not write a near-duplicate.
- The friction was a one-off typo or a trivially recoverable mistake with no structural cause.
- The trigger is normal exploratory back-and-forth (clarifying questions, refinement, scope
  changes) rather than a structural skill issue.

## Confidentiality

**Layer 1 — Hard mechanical block (must run before every write).** Before writing the
observation, scan the proposed body. If it contains any of the following literal substrings,
abort the write and ask the user how to proceed: `AKIA`, `ASIA`, `Bearer` (followed by a
space), `-----BEGIN` (followed by a space), `ghp_`, `ghs_`, `gho_`, `xoxb-`, `xoxp-`, `xoxo-`,
`xoxa-`. Also abort
if the proposed body contains a line that appears to be quoted from a `.env*` file referenced
or read in the current session.

**Layer 2 — Judgement rule.** If you are uncertain whether something belongs in an observation
file — secrets, personal information, internal project details, customer data, internal
codenames — ask the user before writing it. The mechanical block above does not catch
everything; this rule is the catch-all.

## Where to write

Write each observation to `~/.ai-tpk/observations/YYYY-MM-DD-HHMMSS-<rand>-<slug>.md`. The
wall-clock timestamp orders observations; `<rand>` is a random decimal number that keeps two
parallel sessions from colliding even within the same second.

Derive the parts:

- Timestamp: run `date +%Y-%m-%d-%H%M%S` as its own Bash call.
- Rand: run `od -An -N4 -tu4 /dev/random` as a separate Bash call and use the printed digits
  without the leading spaces. The value must be digits only, because `/review-observations`
  and the session-start count match the filename against `-[0-9]+-` at this position.
- Slug: a short kebab-case noun phrase you generate.

**Slug constraint.** The slug must match `[a-z0-9-]{1,40}` — lowercase ASCII letters, digits,
and hyphens only. No slashes, no `..`, no spaces, no shell metacharacters. Sanitize before
writing if needed.

**Write protocol.** Use the literal values printed by the two calls above; no shell variables
or substitutions. Use the Write tool to write the observation to
`~/.ai-tpk/observations/.tmp-<rand>-<slug>`. The Write tool creates the directory if it does not
exist. Then, in a separate Bash call, `mv` that literal path to the final filename. Readers skip
`.tmp-*` files, so they never see a half-written observation.

**Size cap.** Keep the observation body under ~2 KB. If you have more to say, you are choosing
the wrong granularity — split into multiple narrower observations or defer.

**Count cap.** Before writing, check `ls ~/.ai-tpk/observations/*.md 2>/dev/null | wc -l`. If
the count exceeds 50, do not write — instead tell the user: "There are over 50 pending
observations; run `/review-observations` to clear the backlog before logging more."

## Observation format

All five fields go in YAML frontmatter. No body sections. Example:

```markdown
---
timestamp: 2026-04-28T21:31:43Z
trigger: <one-line summary of what prompted the observation>
affected_skill: <skill name, or "none" if not skill-specific>
what_happened: <one short paragraph>
proposed_fix: <one short paragraph, or "unclear — flag for discussion">
---
```

Five fields total, all in frontmatter. This gives the slash command a single parsing approach.
Anything outside the frontmatter is ignored.

## Optional reference

For recurring patterns observed across past reviews, see
`~/.claude/references/task-observer-guide.md` (advisory only).
