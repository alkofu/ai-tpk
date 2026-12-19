# Project Constitution — Injection Block Format

This file is the single source of truth for the `## Project Constitution` injection block. A session that hands work to a subagent which cannot read the target repo's `.claude/` files itself (a planner, implementer, or reviewer) wraps the repo's constitution in this block and puts it in the handoff prompt.

## Block format

Wrap the resolved constitution's contents under a `## Project Constitution` heading and follow with the exact reminder line so the receiving agent knows to apply it:

```
## Project Constitution

{verbatim contents of the resolved .claude/constitution.md}

These principles govern this repository. Plans and changes that violate any of them will be rejected in review.
```

The `## Project Constitution` heading and the reminder line are fixed and must appear verbatim. The `{verbatim contents of the resolved .claude/constitution.md}` line is a placeholder: replace it with the full contents of the constitution file the caller resolves at handoff time (callers differ in how they resolve that path). Each caller decides where in its prompt the block goes.

## Injection rules

- **Missing file:** when no constitution file resolves (the repo has none, or the file was deleted), emit no block at all. Skip injection silently: no warning, no error, and no empty or placeholder block.
- **Re-read at each handoff:** read the file again for every handoff, and do not reuse contents read earlier in the session. A constitution created or changed mid-session applies from the next handoff on.
- **Bootstrap case:** a session that creates `.claude/constitution.md` has no file to inject into the handoffs it makes before the file exists. Injection starts with the first handoff after the file is written, so a review of that work sees the constitution even if its planning and implementation did not.
