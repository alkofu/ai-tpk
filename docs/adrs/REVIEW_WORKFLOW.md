# Review Workflow Guide

> **Note (2026-10-23):** The Intake Gate now runs Askmaw (the `clarify` skill) for every constructive task that will be planned, with one batched round of clarifying questions instead of the former one-question interview loop. Pathfinder no longer runs a scope-confirmation step; it asks only on a real fork between implementation approaches. After Phase 2 reviewers accept, complex plans go to the user for approval and simple plans proceed straight to implementation. The Planning Phase diagram below reflects this flow; see `claude/agents/dungeonmaster.md` for the authoritative rules.

## Overview

The AI TPK agent orchestration system uses an intelligent review workflow that replaces the old "4-mandatory-reviewers-on-every-change" model with a smart "Ruinor-first with opt-in specialists" approach. This dramatically reduces review overhead (60-70% fewer reviews on average) while maintaining the same quality rigor for complex changes.

## The Problem We Solved

**Old Workflow (Removed):**
- ALL changes went through 4 reviewers: Ruinor, Knotcutter, Riskmancer, Windwarden
- Plan review: 4 reviewers mandatory
- Implementation review: same 4 reviewers mandatory
- Total: 8 reviews minimum per feature
- **Problem**: 75% of reviews were wasted on simple changes

**Example:** A simple UI text change would be reviewed by:
1. Ruinor (quality) - useful
2. Knotcutter (complexity) - not needed for text change
3. Riskmancer (security) - not needed for text change
4. Windwarden (performance) - not needed for text change

Result: 3 out of 4 reviews provided no value, wasting time and tokens.

## The New Workflow

### Architecture

#### High-Level Overview

This diagram shows the full DM orchestration pipeline at phase granularity — from session setup through completion — including the two top-level pipeline branches. Intra-phase gates (Investigative Gate, Intake Gate, option questions, complex-plan approval, intermediate review gates, Phase 5 sub-steps) are intentionally omitted here and appear in the Planning Phase and Implementation Phase detail diagrams below. Note: the Investigative Gate inside Phase 1 has four possible terminal outcomes (route to Pathfinder, route to Bitsmith directly, Inconclusive, No-bug-found); two of these bypass Phase 2 Planning entirely and are detailed in the Planning Phase diagram.

```mermaid
flowchart LR
    Request([User Request]) --> Phase0[Phase 0<br/>Session Setup]
    Phase0 --> DM[Dungeon Master<br/>Orchestrator]

    DM -->|"INTENT: constructive<br/>or investigative"| Phase1[Phase 1<br/>Planning]
    DM -->|INTENT: advisory| AdvisoryPhases[Phases A-B-C<br/>Q&A Advisory]

    Phase1 --> Phase2[Phase 2<br/>Plan Review]
    Phase2 --> Phase3[Phase 3<br/>Implementation]
    Phase3 --> Phase4[Phase 4<br/>Implementation Review]
    Phase4 --> Phase5[Phase 5<br/>Completion]
    Phase5 --> Complete([Complete])
    AdvisoryPhases --> Complete

    style Phase0 fill:#ede7f6
    style DM fill:#e1f5ff
    style Phase1 fill:#fff4e6
    style Phase2 fill:#ffeedd
    style Phase3 fill:#e8f5e9
    style Phase4 fill:#dcedc8
    style Phase5 fill:#e0f2f1
    style AdvisoryPhases fill:#fce4ec
    style Complete fill:#d4edda
```

#### Planning Phase Detail

This diagram covers the constructive and investigative planning pipeline (Phase 1 + Phase 2). Advisory sessions follow a separate path shown only in the High-Level Overview above. The Investigative Gate has four possible outcomes; two of them (Bitsmith-direct and No-bug-found) exit the planning pipeline entirely and are labeled on the diagram.

```mermaid
flowchart TD
    Start([DM: Need Planning?]) --> InvGate{Investigative<br/>Gate}

    InvGate -->|"investigative task"| Tracebloom[Tracebloom<br/>Diagnostic Report]
    InvGate -->|"constructive task"| IntakeGate{Intake Gate<br/>skip signal?}

    Tracebloom -->|"routes per<br/>Recommended next action"| TBDecision{Tracebloom<br/>Outcome}
    TBDecision -->|"Route to Pathfinder<br/>for planning a fix"| IntakeGate
    TBDecision -->|"Fix is trivial —<br/>route to Bitsmith directly"| SkipPlanning([Exit to Phase 3<br/>Bitsmith-direct])
    TBDecision -->|"Inconclusive"| UserChoice([Present to user<br/>for direction])
    TBDecision -->|"No bug found"| NoBug([Session ends or<br/>user re-states request])

    IntakeGate -->|"no — every planned<br/>constructive task"| Askmaw["Askmaw<br/>clarify: code scan<br/>→ question batch<br/>or Task Brief"]
    IntakeGate -->|"yes — --docs,<br/>Tracebloom report,<br/>or revision"| ExploreGate{Explore-Options<br/>Gate}
    Askmaw -->|"questions"| UserAnswers[User answers<br/>all questions<br/>in one round]
    UserAnswers -->|"re-invoke with<br/>Intake Answers"| Askmaw
    Askmaw -->|"Task Brief"| ExploreGate

    ExploreGate -->|"--explore-options flag"| PFExplore["Pathfinder<br/>STOP_AFTER_SCOPE: true<br/>→ Option Question<br/>→ user selects"]
    ExploreGate -->|"no flag"| PF[Pathfinder<br/>first invocation]
    PFExplore -->|"user selects option<br/>and asks to proceed"| PF

    PF --> ForkQ{Real fork between<br/>approaches?}
    ForkQ -->|"no — decide and<br/>record in plan"| Checklist
    ForkQ -->|"yes — Option Question<br/>to user, once"| UserPick[User picks option]
    UserPick -->|"re-invoke Pathfinder<br/>with Confirmed Scope"| PF2[Pathfinder<br/>second invocation]
    PF2 --> Checklist

    Checklist[Pre-Submission<br/>Checklist ×10] --> SavePlan[Save to<br/>~/.ai-tpk/plans<br/>+ PLAN_COMPLEXITY]
    SavePlan --> MandatoryR[DM → Ruinor<br/>Mandatory Baseline Review]

    MandatoryR --> Decision{Ruinor Flags<br/>Specialists?}

    Decision -->|No Flags| Assess1{Ruinor<br/>Pass?}
    Decision -->|Flags Present| Specialists

    subgraph Specialists["🎯 Specialist Reviews (Conditional)"]
        RS1[Riskmancer<br/>Security Deep-Dive]
        W1[Windwarden<br/>Performance Analysis]
        K1[Knotcutter<br/>Complexity Review]
        TH1[Truthhammer<br/>Factual Validation]
    end

    Specialists --> Assess2{All Reviews<br/>Pass?}

    Assess1 -->|REJECT/REVISE| Feedback[DM Sends<br/>Consolidated Feedback]
    Assess2 -->|REJECT/REVISE| Feedback
    Feedback --> PF
    Assess1 -->|ACCEPT| Approval{Complex<br/>plan?}
    Assess2 -->|ACCEPT| Approval
    Approval -->|"no — simple"| Next([To Implementation<br/>Phase])
    Approval -->|"yes — show plan"| UserApproval{User<br/>approves?}
    UserApproval -->|approve| Next
    UserApproval -->|"requests changes"| PF

    style MandatoryR fill:#ffebcc
    style Specialists fill:#e6f3ff
    style Next fill:#e8f5e9
    style Tracebloom fill:#f3e5f5
    style Askmaw fill:#e8eaf6
    style Checklist fill:#fff4e6
```

#### Implementation Phase Detail

This diagram covers Phase 3 (Execution) through Phase 5 (Completion) for the constructive and investigative pipelines, including the plan-type routing decision, the intermediate review gate, and the Resolution Gate loop. The advisory pipeline does not pass through this diagram.

```mermaid
flowchart TD
    ApprovedPlan([Approved Plan]) --> Routing{Phase 3 Routing<br/>documentation-primary?}

    Routing -->|"yes — plan-type.sh → quill"| Quill[Quill<br/>Mode A primary writer]
    Routing -->|"no — plan-type.sh → bitsmith"| Bitsmith[Bitsmith<br/>Implements]

    Quill --> IntGate{2 unreviewed<br/>execution calls?}
    Bitsmith --> IntGate

    IntGate -->|"yes — invoke Ruinor,<br/>reset counter"| InterimR[Ruinor<br/>Intermediate Review]
    IntGate -->|"no — continue"| MoreSteps{More plan<br/>steps?}
    InterimR --> MoreSteps

    MoreSteps -->|"yes — same agent,<br/>no re-route"| Routing
    MoreSteps -->|"no — all steps done"| Phase4

    Phase4[DM → Ruinor<br/>Phase 4 Mandatory Review] --> P4Decision{Ruinor Flags<br/>Specialists?}

    P4Decision -->|No Flags| P4Assess1{Ruinor<br/>Pass?}
    P4Decision -->|Flags Present| P4Specialists

    subgraph P4Specialists["🎯 Specialist Reviews (Conditional)"]
        RS2[Riskmancer<br/>Security Vulnerabilities]
        W2[Windwarden<br/>Performance Optimization]
        K2[Knotcutter<br/>Simplification]
        TH2[Truthhammer<br/>Factual Validation]
    end

    P4Specialists --> P4Assess2{All Reviews<br/>Pass?}

    P4Assess1 -->|REJECT/REVISE| P4Feedback[DM Sends<br/>Consolidated Feedback]
    P4Assess2 -->|REJECT/REVISE| P4Feedback
    P4Feedback --> P4Fix[Bitsmith<br/>Fixes Issues]
    P4Fix --> Phase4
    P4Assess1 -->|ACCEPT / ACCEPT-WITH-RESERVATIONS| Phase5
    P4Assess2 -->|ACCEPT / ACCEPT-WITH-RESERVATIONS| Phase5

    subgraph Phase5["Phase 5: Completion"]
        Step5a["5a — Reservations Logging<br/>(if any ACCEPT-WITH-RESERVATIONS)"]
        Step5b["5b — Documentation Update<br/>Branch 1: skip (no planning session)<br/>Branch 2: skip (Quill already ran Phase 3)<br/>Branch 3: invoke Quill meta-update"]
        Step5c{5c — Resolution Gate<br/>reservations logged?}
        Step5d["5d — Completion Summary"]
        Step5e["5e — Worktree Log"]

        Step5a --> Step5b
        Step5b --> Step5c
        Step5c -->|"no reservations"| Step5d
        Step5c -->|"ALL MINOR — auto-fix"| AutoFix["Bitsmith fixes<br/>MINOR issues"]
        Step5c -->|"any MAJOR/CRITICAL<br/>— prompt user"| UserPrompt["Present options:<br/>Fix now / Proceed"]
        AutoFix -.->|"→ Phase 4 re-review<br/>→ Quill re-invoke (Branch 3)<br/>→ 5a log new reservations<br/>logged only — no re-trigger"| Step5a
        UserPrompt -->|"user: Fix now"| AutoFix
        UserPrompt -->|"user: Proceed"| Step5d
        Step5d --> Step5e
    end

    Phase5 --> Complete([Complete])

    style Phase4 fill:#ffebcc
    style P4Specialists fill:#e6f3ff
    style Complete fill:#d4edda
    style Quill fill:#fce4ec
    style InterimR fill:#fff3e0
    style Phase5 fill:#e0f2f1
```

### Review Agents

#### Ruinor - Mandatory Baseline Reviewer

**Always runs for:**
- ALL plan reviews
- ALL implementation reviews

For the authoritative provides list and configuration, see [`claude/agents/ruinor.md`](/claude/agents/ruinor.md).

#### Riskmancer - Security Specialist

**Only runs when:**
- Ruinor flags security concerns beyond baseline checks, OR
- User explicitly requests with `--review-security` flag, OR
- Plan/code contains security keywords (heuristic fallback)

For the authoritative provides list and configuration metadata, see [`claude/agents/riskmancer.md`](/claude/agents/riskmancer.md). For trigger keywords, see [`claude/references/specialist-triggering.md`](/claude/references/specialist-triggering.md).

#### Windwarden - Performance Specialist

**Only runs when:**
- Ruinor flags performance concerns beyond baseline checks, OR
- User explicitly requests with `--review-performance` flag, OR
- Plan/code contains performance keywords (heuristic fallback)

For the authoritative provides list and configuration metadata, see [`claude/agents/windwarden.md`](/claude/agents/windwarden.md). For trigger keywords, see [`claude/references/specialist-triggering.md`](/claude/references/specialist-triggering.md).

#### Knotcutter - Complexity Specialist

**Only runs when:**
- Ruinor flags complexity concerns beyond baseline checks, OR
- User explicitly requests with `--review-complexity` flag, OR
- Plan/code contains complexity keywords (heuristic fallback)

For the authoritative provides list and configuration metadata, see [`claude/agents/knotcutter.md`](/claude/agents/knotcutter.md). For trigger keywords, see [`claude/references/specialist-triggering.md`](/claude/references/specialist-triggering.md).

#### Truthhammer - Factual Validation Specialist

**Only runs when:**
- Ruinor flags factual verification concerns about external system behavior, OR
- User explicitly requests with `--verify-facts` flag, OR
- Plan/code contains factual-validation keywords (heuristic fallback)

For the authoritative provides list and configuration metadata, see [`claude/agents/truthhammer.md`](/claude/agents/truthhammer.md). For trigger keywords, see [`claude/references/specialist-triggering.md`](/claude/references/specialist-triggering.md).

## Triggering Mechanisms

The workflow uses three triggering mechanisms (in priority order):

### 1. User Flags (Explicit Control) - HIGHEST PRIORITY

Users can explicitly request specialist reviews by adding flags to their request:

```bash
# Request specific specialist reviews
claude --agent dungeonmaster "Add OAuth login --review-security"
claude --agent dungeonmaster "Optimize database queries --review-performance"
claude --agent dungeonmaster "Refactor authentication module --review-complexity"

# Request all specialists
claude --agent dungeonmaster "Major feature overhaul --review-all"
```

**When user flags are present:**
- Specified specialists are ALWAYS invoked, regardless of other triggers
- Ruinor still runs first (mandatory baseline)
- User flags carry through from plan review to implementation review

### 2. Ruinor Recommendations (Primary Trigger) - PREFERRED

Ruinor's 6-phase investigation protocol includes **Phase 5: Specialist Assessment**, where it evaluates whether concerns extend beyond baseline checks.

**Example Ruinor output:**

```
### Specialist Recommendations

**Riskmancer (Security)**: Plan introduces JWT authentication without
explicit mention of token expiry, refresh strategy, or CSRF protection.
Recommend security specialist deep-dive.

**Windwarden (Performance)**: Proposed user search endpoint has no
pagination strategy and queries against unindexed email field.
Recommend performance specialist review.
```

**Orchestrator action:**
- Parses the "Specialist Review Recommended" field from Ruinor's output
- Invokes flagged specialists in parallel
- Collects verdicts from all reviewers

**Why this is preferred:**
- Ruinor has full context from thorough review
- Decisions based on actual findings, not keyword heuristics
- Adapts to codebase patterns over time

### 3. Keyword Detection (Heuristic Fallback) - LAST RESORT

If no user flags present AND Ruinor doesn't recommend specialists, the orchestrator checks plan/code content for specialist keywords.

The canonical keyword list (security, performance, complexity, and factual-validation keywords with their specialist mappings) is maintained in [`claude/references/specialist-triggering.md`](/claude/references/specialist-triggering.md). Truthhammer's list is intentionally narrow — see that reference for the rationale.

**Limitations:**
- Less precise than Ruinor recommendations
- May miss context-dependent concerns
- Can produce false positives (e.g., "password" in documentation)

**Why it exists:**
- Safety net for cases where Ruinor misses a concern
- Catches obvious specialist-level work before implementation begins
- Better than no specialist review when needed

## Impact Metrics

### Efficiency Gains

**Simple changes (70% of workload):**
- Old: 8 reviews (4 plan + 4 implementation)
- New: 2 reviews (Ruinor only for both gates)
- **Reduction: 75%**

**Medium complexity (20% of workload):**
- Old: 8 reviews
- New: 4 reviews (Ruinor + 1 specialist at both gates)
- **Reduction: 50%**

**Complex changes (10% of workload):**
- Old: 8 reviews
- New: 4-10 reviews (Ruinor + 1-4 specialists at both gates)
- **Reduction: 0-50%**

**Average across typical workload:**
- **60-70% fewer reviews**
- **Same quality rigor for complex changes**
- **Faster iteration for simple changes**

### Quality Maintained

**Test case: JWT Authentication Feature**
- Old workflow: Would run 4 reviewers at each gate (Ruinor, Riskmancer, Windwarden, Knotcutter)
  - Riskmancer useful (found 8 security gaps)
  - Windwarden not needed (no performance concerns)
  - Knotcutter not needed (simple implementation)
- New workflow: Ran 2 reviewers at each gate (Ruinor, Riskmancer)
  - Ruinor flagged security concerns → triggered Riskmancer
  - Riskmancer found same 8 security gaps
  - **Result: Same quality, 50% fewer reviews**

## User Guide

### When to Use Review Flags

**Use `--review-security` when:**
- Adding or modifying authentication/authorization
- Implementing payment processing or PII handling
- Working with cryptography, encryption, or secrets
- Integrating external APIs with security boundaries
- Any feature where security is a primary concern

**Use `--review-performance` when:**
- Optimizing database queries or adding indexes
- Implementing pagination or caching strategies
- Working with large datasets or algorithmic complexity
- Building real-time or high-throughput features
- Any feature where performance is a primary concern

**Use `--review-complexity` when:**
- Refactoring across multiple files or systems
- Introducing new abstractions or architectural patterns
- Simplifying over-engineered code
- Any feature where complexity management is a concern

**Use `--review-all` when:**
- Major feature overhauls touching multiple domains
- High-risk changes requiring maximum scrutiny
- Not sure which specialists are needed (better safe than sorry)

### When to Trust Ruinor Alone

**Don't add flags when:**
- Making simple bug fixes or UI tweaks
- Updating configuration or documentation
- Making small, isolated changes
- Following established patterns without innovation

Ruinor will automatically flag specialists if your "simple" change has hidden complexity.

### Best Practices

1. **Start without flags** - Let Ruinor triage for you
2. **Add flags for known concerns** - If you know it's security-sensitive, say so
3. **Use `--review-all` for uncertainty** - Better to over-review than under-review on critical changes
4. **Trust the process** - Ruinor's recommendations are based on actual code review, not guesses
5. **Review the verdicts** - Pay attention to what specialists found and learn patterns

## Technical Implementation

See `claude/agents/dungeonmaster.md` for the orchestrator implementation and `claude/agents/{reviewer}.md` for each reviewer's metadata and trigger configuration.

## Migration Notes

### What Changed

**Removed:**
- Mandatory 4-reviewer gates on all changes
- Parallel invocation of all reviewers regardless of content
- 8 minimum reviews per feature

**Added:**
- Ruinor as mandatory baseline reviewer
- Specialist triggering via Ruinor recommendations (primary)
- User flags for explicit specialist requests
- Keyword-based heuristic fallback
- Agent metadata (`mandatory`, `invoke_when`)

**Unchanged:**
- Review verdict taxonomy (REJECT/REVISE/ACCEPT-WITH-RESERVATIONS/ACCEPT)
- Severity scales — Scale A (CRITICAL/MAJOR/MINOR, Ruinor) and Scale B (CRITICAL/HIGH/MEDIUM/LOW, specialist reviewers); both defined in `claude/references/verdict-taxonomy.md`
- Review quality standards and investigation protocols
- Plan and implementation review gates still exist
- Revision loops still iterate until all reviewers accept

### Backward Compatibility

The new workflow is fully compatible with existing:
- Agent definitions (metadata added but not required)
- Plan formats (no changes needed)
- Review output formats (specialist recommendations added to Ruinor)
- Orchestration logic (enhanced, not replaced)

Existing workflows continue to work; they just run more efficiently now.

## Key Principles

> **Note:** These principles are recorded here as ADR-level design decisions. The authoritative runtime sources for these rules are [`claude/agents/dungeonmaster.md`](/claude/agents/dungeonmaster.md) (orchestration rules, intermediate review gates, REJECT remediation) and [`claude/agents/ruinor.md`](/claude/agents/ruinor.md) with its [`baseline-review`](/claude/skills/baseline-review/SKILL.md) skill (review verdicts and adversarial mode). When the runtime behavior diverges from this list, the agent files are authoritative.

- **Plans are artifacts** - Saved to `~/.ai-tpk/plans/{repo-slug}/` for visibility and persistence
- **Reviews are ephemeral** - Verdicts returned in-memory, not saved to files
- **Quality gates enforce quality** - No execution without approved plan, no completion without approved implementation
- **Intelligent triage** - Ruinor provides mandatory baseline, specialists handle deep expertise
- **Revision loops** - Plans and code iterate until all reviewers accept
- **DM never implements** - All work is delegated to specialized agents
- **Hard intermediate review gates** - After 2 consecutive execution-agent invocations (Bitsmith or Quill), a Ruinor review gate is mandatory before continuing; the counter resets after each intermediate or Phase 4 review
- **REJECT verdicts require remediation** - When Ruinor issues REJECT, Bitsmith must provide a written remediation brief before re-review to prevent rubber-stamp approvals
- **Documentation follows implementation** - Quill is invoked as Phase 3 primary writer for documentation-primary plans (Mode A), or as a Phase 5b meta-updater for standard plans (Mode B); any post-documentation code changes must re-enter the implementation review gate and Quill must be re-invoked
- **Constitution compliance is a mandatory review criterion** - Ruinor verifies every plan and implementation against the Project Constitution principles via the Constitution Compliance Check in its preloaded `baseline-review` skill. The constitution — including principle definitions, severity rules, and worked examples — is injected into Ruinor's delegation prompt by DM; see [`.claude/constitution.md`](/.claude/constitution.md) for the canonical contract, [`claude/skills/baseline-review/SKILL.md`](/claude/skills/baseline-review/SKILL.md) for the operational instruction, and [`claude/agents/dungeonmaster.md`](/claude/agents/dungeonmaster.md) for the injection logic.

## Future Enhancements

Potential improvements to the review workflow:

1. **Machine learning-based triggering** - Learn from past reviews which specialists were most valuable
2. **Confidence scoring** - Ruinor could assign confidence to specialist recommendations
3. **Specialist combinations** - Some work benefits from specialist pairs (e.g., Riskmancer + Windwarden for database security)
4. **Review caching** - Skip re-review of unchanged portions of code
5. **Progressive review** - Start with Ruinor, add specialists incrementally based on findings

## References

- [Agent Reference](/docs/AGENTS.md) - Agent catalog and quick reference
- [Agent Operational Specs](/claude/agents/) - Detailed operational specs, tool lists, and workflows for each agent
- [Hooks](/docs/HOOKS.md) - Hooks and settings reference
- [Dungeon Master Agent](/claude/agents/dungeonmaster.md) - Orchestration logic implementation
- [Ruinor Agent](/claude/agents/ruinor.md) - Baseline reviewer implementation
- [Specialist Agents](/claude/agents/) - Riskmancer, Windwarden, Knotcutter implementations
