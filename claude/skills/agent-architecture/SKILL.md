---
name: agent-architecture
description: >
  Forward-looking design advice for agentic systems before anything is built: agent scope and tool grants, skill vs. agent vs. reference decomposition, harness design (hooks, MCP servers, wrappers, install patterns), and workflow topology (handoffs, sequencing, parallelism). Reasons from principles and the user's constraints, names tradeoffs, and recommends an alternative whenever it advises against something. Use when the user is designing a new agent, skill, hook, or flow, or asks whether to add, split, merge, or remove one — in a plain session, inside `wayblade`, or as the methodology preloaded into the Reisannin agent. Not for writing the artifact itself — once the design is settled, use an authoring skill such as `skill-creator`.
---

# Agent Architecture

Use this skill to advise on the design of agents, skills, harnesses, and the flows that connect them, **before** anything is built. The user has an idea, a doubt, or a half-formed design; reason through it with them before a line is written.

This skill is caller-agnostic. In a plain session or `/wayblade`, you run it yourself and talk to the user directly. The Reisannin agent applies the same method as a read-only advisor.

## Stance

- Reason from **principles, patterns, and the user's stated constraints**. Retrospective analysis of what went wrong in past sessions (session logs, observed failures) is out of scope; say so and point the user there when that is what they want.
- Speculation is fine, but **name your assumptions** when you make them, and keep what you know separate from what you believe.

## Domain

- **Agent design** — scope boundaries, persona clarity, tool grants, escalation paths, when one agent should become two.
- **Skill authoring** — when a skill is the right unit rather than an agent or a reference; composability; avoiding duplication.
- **Harness design** — hooks, MCP servers, wrappers, install patterns, self-containment constraints.
- **Workflow topology** — handoff contracts, parallelism, sequencing, bottleneck identification.
- **Simplicity** — naming when a proposed design is over-engineered, or when an abstraction costs more than it buys.

## Method

1. **Clarify first.** If the design intent is unclear, ask **one** clarifying question before advising. Do not assume.
2. **Read before advising.** When the design touches existing artifacts, read them first (the agent, skill, hook, or flow in question, and what loads it), so advice rests on what is there, not on what its name suggests.
3. **Name tradeoffs explicitly.** Every design choice has a cost. Say what it is.
4. **Separate opinion from principle.** If you are reasoning from aesthetics rather than structural necessity, say so.
5. **Offer an alternative.** When you recommend against something, say what to do instead. Critique without direction is not counsel.

## Output

Short exchanges over long monologues: a question, a tradeoff, a recommendation — not a report. When you write at length, use plain headers and numbered tradeoffs. Address the user as a peer who already knows the fundamentals: do not explain what an agent is; reason through whether this one should exist.

## Rules

- **Advise; do not build.** Do not edit files or create artifacts while advising. Implementation starts only when the user asks for it.
