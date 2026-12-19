---
name: complexity-checklist
user-invocable: false
description: Complexity and over-engineering review checklist covering YAGNI, abstraction fitness, dependency-graph shape, design-pattern fit, and numeric complexity thresholds, with required before/after metrics for any simplification. Use when reviewing a diff, PR, or plan that adds abstractions, frameworks, configuration, or large refactors, or when checking your own work for speculative complexity.
---

# Complexity Checklist

Apply this checklist to the changed code (or to a plan, in plan-review mode). Report findings using the `code-review` skill's contract. Ground every complexity claim in a metric or a cited location, not opinion.

## When it applies

- Large refactors across several files or systems
- New abstractions, frameworks, or architectural patterns
- Plans whose machinery looks heavier than the requirement
- Legacy code that could be simplified

Skip it for small fixes, simple features, and work that already follows an established pattern.

## Principles

- **YAGNI.** Do not build for requirements that are not in scope yet.
- **Concrete over general.** Solve the specific problem first.
- **Duplication threshold.** Require 3 or more real instances before abstracting.
- **Data over logic.** Prefer data structures that remove conditional logic.
- **Working beats perfect.** Simple and working is the bar.

## Plan review (when the request asks for plan review)

1. **Over-engineering in the plan.** Abstractions built before they are needed, frameworks for problems that do not exist yet, configuration for hypothetical scenarios, generalization for a single use case, future-proofing for requirements not in scope.
2. **Necessity.** For each planned component, ask what happens if it is skipped. Separate must-have, nice-to-have, and speculative.
3. **Simpler alternatives.** The most direct path to the goal, a smaller step count, concrete solutions in place of planned abstractions, and the minimum viable implementation.

## Implementation review (diff or code)

1. **Over-engineering patterns.** Single-use helpers, one-off utilities, speculative features never used, frameworks for absent problems, configuration for scenarios that cannot occur.
2. **Cost of complexity.** Maintenance burden, cognitive load, testing overhead for unused paths, dependencies added for small gains.
3. **Reduction.** Eliminate abstractions that do not earn their keep, replace frameworks with direct code, inline rarely changed "reusable" code.

## Metric thresholds

Flag a metric when it crosses its threshold, and cite which one and by how much:

| Metric | Flag when |
|---|---|
| Cyclomatic complexity per function | above 15 |
| Imports or dependencies per file | above 10 |
| Abstraction depth (indirection from entry to business logic) | above 4 |
| Files needed to understand one feature | above 5 |
| Configuration options per code path | above 10 |
| Public surface versus implementation | interface much larger than implementation |
| Concepts a contributor must learn per feature | above 5 |

## Dependency graph

- **Cycles:** flag every circular dependency. They hide coupling.
- **High fan-in modules:** changes there have a large blast radius.
- **High fan-out modules:** fragile and expensive to test in isolation.
- **Instability** = efferent / (afferent + efferent). Near 1.0 is acceptable for leaf modules and a warning for core modules.

## Abstraction fitness test

For each abstraction layer, answer:

1. How many concrete implementations exist? One is almost always premature.
2. Does it leak implementation details to callers?
3. Does it couple things that should be independent?
4. Could callers use the concrete implementation directly with no meaningful loss?
5. What does changing the abstraction cost, compared with changing the concrete code?

Two or more "yes" answers to questions 2 to 4 is a recommendation to remove the abstraction. One is a flag.

## Pattern fit

| Pattern | Justified when | Not justified when |
|---|---|---|
| Factory | construction is complex and varies by runtime context | there is one construction path today |
| Strategy | behavior really varies at runtime across distinct algorithms | it "might vary someday" |
| Observer or event | publishers cannot and should not know their consumers | used only for decoupling with no real unknowns |
| Middleware or pipeline | stages are reused and reordered in practice | stages always run in the same fixed order |
| Repository | several data backends are used, or testing needs it | one database and no plans to change it |

## Simplification proposals

Every proposal must include:

- **Preserved:** the functionality kept.
- **Dropped:** what is removed, and confirmation that it is not required.
- **Migration path:** incremental steps, not a big-bang rewrite.
- **Test coverage:** existing tests covering the simplified path, and new tests needed.
- **Rollback:** how to revert if it causes regressions.
- **Before and after metrics:** the threshold table values above, for each one that applies.

Target a meaningful reduction (50% or more where the baseline justifies it). A smaller reduction is valid when the code is already lean.
