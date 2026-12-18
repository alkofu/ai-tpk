# Explore-Options Gate

The Dungeon Master (`~/.claude/agents/dungeonmaster.md`) reads this file when the `--explore-options` flag is explicitly present in a constructive-pipeline message. Section names such as "Phase 1", "Intake Gate", and "Pathfinder re-invocation template" refer to that agent file.

**Explore-Options Gate** (scope-exploration-only, between step 2 and step 3):

Trigger only when the `--explore-options` flag is explicitly present.

When triggered:
- Invoke Pathfinder with `STOP_AFTER_SCOPE: true` and the Task Brief from the Intake Gate. Pathfinder researches the codebase, produces an `## Option Question` (objective, assumptions, affected subsystems, out of scope, and implementation options), then returns this output to DM without writing a plan.
- DM presents scope + options to the user and waits for explicit selection. Do not proceed until the user responds.
- **If the user does not ask to proceed with planning:** The scope-exploration session is complete — no plan is written, no execution follows. DM delivers a brief completion summary and the session concludes.
- **If user selects an option and asks to continue:** Re-invoke Pathfinder with the `## Confirmed Scope` block (using the Pathfinder re-invocation template defined in pathfinder.md Section 4) and proceed to step 3.
- **If user rejects presented options or requests a different approach:** Re-invoke Pathfinder with `STOP_AFTER_SCOPE: true` and the user's feedback as additional constraints appended to the delegation prompt. Repeat the scope + options presentation.
