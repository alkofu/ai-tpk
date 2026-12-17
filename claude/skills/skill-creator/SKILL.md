---
name: skill-creator
description: Create a new skill or improve an existing one. Use whenever the user wants to turn a workflow into a skill, write a SKILL.md from scratch, revise a skill's instructions, or make a skill trigger more reliably. Trigger on phrases like "make a skill for X", "turn this into a skill", or "this skill never kicks in", even when the user does not say "skill-creator".
---

# Skill Creator

Create and improve skills. A skill is a folder with a `SKILL.md` (YAML frontmatter plus instructions) and optional files that `SKILL.md` points to.

## Scope

This skill uses only what Claude Code provides: reading and writing files, following a skill's steps in the session, and asking the user for feedback in the conversation. It does not rely on grader, benchmark, eval-viewer, or packaging scripts, because none are bundled with it.

Everything a skill needs must live inside the skill's own directory. Installed skills carry no references back to the repository they came from, so do not point a skill at repo paths.

## Communicating with the user

Match the user's vocabulary. "Skill" and "trigger" are fine. For "JSON", "assertion", or "eval", use the term only if the user used it first, and otherwise explain it in a few words.

## Process

Work out where the user is in this process and start there. They may have only an idea, or a draft that only needs testing.

1. **Capture intent.** If the conversation already contains the workflow ("turn this into a skill"), extract it first: the tools used, the steps in order, the corrections the user made, and the input and output formats. Confirm the gaps with the user before writing.
2. **Interview.** Ask about edge cases, input and output formats, example files, success criteria, and dependencies. Do not write the skill until these are settled.
3. **Write the SKILL.md.** See the writing guide below.
4. **Test.** Run the skill on realistic prompts. See "Testing".
5. **Review and improve.** Read the outputs with the user, change the skill, and test again. See "Improving the skill".
6. **Tune the trigger.** Check the description against realistic queries. See "Tuning the trigger".

## Writing the SKILL.md

Frontmatter:

- `name`: the directory name, unchanged.
- `description`: the only field that decides whether Claude consults the skill. Say what the skill does and list the contexts and phrases that should trigger it. Claude tends to under-trigger skills, so write the description slightly pushy: name the situations where the skill is useful even when the user does not name it.

Body:

- Write imperative instructions. Say why each non-obvious rule matters, so the model can apply the reason to cases the rule did not list.
- Prefer explaining over MUST and NEVER. Keep capitals for the few rules that matter most.
- Give the output format as a template or a short example when the format matters.
- Keep the body under 500 lines. Move long reference material into a `references/` file in the skill directory, and say when to read it ("read `references/aws.md` only for AWS deployments").
- For a skill that covers several variants, put the workflow and the selection rule in `SKILL.md` and one file per variant under `references/`. The model then reads only the variant it needs.
- Put a step in a script under the skill's `scripts/` directory when it has one correct output for a given input. Keep judgment calls in prose. See `~/.claude/references/deterministic-steps.md`.
- Do not include malware, exploit code, or instructions for unauthorized access. A skill's behavior should match what its description says.

### Anatomy

```
skill-name/
├── SKILL.md        (required: frontmatter + instructions)
├── references/     (optional: loaded on demand)
├── scripts/        (optional: deterministic steps)
└── assets/         (optional: templates and files used in output)
```

Loading works in three levels: the name and description are always in context, `SKILL.md` loads when the skill triggers, and bundled files load only when `SKILL.md` points to them.

## Testing

Come up with 2–3 prompts that a real user would type, and show them to the user: "Here are a few test cases. Do these look right, or should I add more?"

Run each prompt by following the skill in this session, one at a time. Keep the outputs in the conversation. Do not write test files into the skill directory.

- For output with a checkable result (a file transform, a fixed workflow, a required format), check each output against the skill's own rules and list which rules passed and which failed.
- For subjective output (writing style, design), ask the user to judge it.
- A baseline run (same prompt, no skill) is optional. If the user wants proof that the skill helps, run the baseline with the Agent tool in parallel with the skill run.

## Improving the skill

After the user reviews the outputs, ask what they would change. Empty or positive feedback means the output is fine. Spend the effort on specific complaints.

Then make the change, following these rules:

1. **Generalize.** A skill is used across many prompts, not only the examples under review. If a fix only works for the test prompt, it is overfitting. Try a different framing for a stubborn problem instead of a narrower rule.
2. **Keep it lean.** Read the transcripts, not only the final outputs. If the skill makes the model do unproductive work, remove the instruction that causes it and test again.
3. **Explain the why.** If a rule has a reason, state the reason.
4. **Bundle repeated work.** If each test run wrote the same helper or followed the same multi-step routine, put it in the skill's `scripts/` directory once and point the skill at it.

Rerun all the test prompts after each change, and check the same things as before so the results compare.

## Tuning the trigger

Claude consults a skill only for tasks it cannot easily do on its own. A simple request such as "read this PDF" may not trigger a skill even when the description matches. The trigger queries therefore need to be substantial.

1. Write 8–10 queries that should trigger the skill and 8–10 that should not. Make them realistic: file paths, column names, company or project context, casual phrasing, the occasional typo.
2. Make the should-not-trigger queries near-misses: they share keywords or topics with the skill but need a different tool. "Write a fibonacci function" is too easy to be useful as a negative case.
3. Show the list to the user and let them change it before you use it.
4. For each query, decide from the description alone whether you would pick this skill. Where the skill would be missed, add the missing phrase or context to the description. Where it would fire on a near-miss, state the boundary in the description.
5. Recheck the whole list after each edit. Keep the description to about 100 words, because it is always in context.

## Writing style

Write the skill in the second person to the model, in plain sentences. Start with a draft, then reread it as if you had never seen the task, and fix what is unclear.

## Reference files

Long material (schemas, catalogs, per-variant detail) belongs in `references/` inside the skill, linked from `SKILL.md` with a clear trigger for when to read it. Keep each reference file focused on one topic. Add a table of contents to any reference file over 300 lines.
