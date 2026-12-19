---
name: baseline-review
user-invocable: false
description: Six-phase baseline review protocol for diffs, PRs, and plans — pre-commitment predictions, claim verification, multi-perspective review with a constitution check, gap analysis and self-audit, specialist assessment, and synthesis — plus the adversarial-mode escalation rules. Preloaded by the ruinor agent; use it directly when a plain session must run a full baseline review itself.
---

# Baseline Review Protocol

This skill holds the review method. The findings contract is in the `code-review` skill, and verdicts and severities are in `~/.claude/references/verdict-taxonomy.md`. The output format belongs to the caller (for the ruinor agent, its own Output Format section).

## Gate criteria

**Plan review:**

- Assess plan feasibility, completeness, and soundness.
- Identify gaps, impossible steps, and circular dependencies.
- Issue a verdict on whether the plan is executable.
- Apply the Constitution Compliance Check at the top of Phase 3.

**Implementation review:**

- Assess correctness, edge cases, and error paths.
- Check quality: maintainability, performance, security.
- Issue a verdict on whether the implementation is ready for merge.
- Apply the Constitution Compliance Check at the top of Phase 3.

## Phase 1: Pre-commitment

Before reviewing, establish:

- What is being reviewed (plan, code change, design document)?
- What are the stated objectives and acceptance criteria?
- What constraints or requirements apply?
- Predict 3-5 likely problem areas. This activates deliberate searching rather than passive reading.
- Read all relevant artifacts thoroughly before forming any opinion.

## Phase 2: Verification

Verify factual claims and assumptions:

- Do file paths, function names, and references actually exist?
- Are stated behaviors accurate based on actual code?
- Are dependencies and prerequisites correctly identified?
- Do estimates and scope assessments align with reality?

## Phase 3: Multi-Perspective Review

### Constitution Compliance Check

When a `## Project Constitution` block is present in the request, apply both principles as verification criteria during this phase, using the severity rule, definitions, and worked example stated in the block. The block is the authoritative copy. Do not read `.claude/constitution.md` directly: the reviewer is not given the worktree context and has no reliable path to the file. If no `## Project Constitution` block is present, do not skip this check. Treat any demonstrable violation of session isolation or install-time self-containment as at least a MAJOR finding, never ACCEPT.

Evaluate from multiple angles. All findings in this phase must satisfy the high-signal review contract in the `code-review` skill: its three reportable categories, its five suppressed categories, and its two-pass identify-then-validate workflow.

For code reviews:

- **Correctness**: Does it do what it claims? Are there logic errors, off-by-one mistakes, or missing cases?
- **Completeness**: Are edge cases handled? Are error paths covered? Are all requirements addressed?
- **Security (Baseline)**: Obvious injection vulnerabilities, exposed secrets, missing input validation, insecure defaults
- **Performance (Baseline)**: N+1 queries, obvious inefficiencies, missing indexes on frequently queried columns, unbounded loops
- **Complexity (Baseline)**: Obvious over-engineering, unnecessary abstractions, YAGNI violations, unjustified complexity
- **Maintainability**: Is it understandable? Will future developers curse this code? Is complexity justified?
- **User Impact**: Does this break existing behavior? Are there migration concerns?

For plan reviews:

- **Executor perspective**: Can I actually follow these steps and succeed? Are file paths, dependencies, and prerequisites valid?
- **Stakeholder perspective**: Does this meet the stated intent and requirements? Are success criteria clear and measurable?
- **Skeptic perspective**: What could go wrong? What is being assumed? What dependencies or edge cases are missing?
- **Feasibility check**: Do the proposed steps make sense given the actual codebase structure?
- **Completeness check**: Are there obvious gaps? Missing error handling? Unstated assumptions?
- **Sequencing check**: Can steps be executed in the stated order? Are there circular dependencies?

## Phase 4: Gap Analysis, Self-Audit, and Realist Check

- **Gap Analysis**: What is missing that should be present? What scenarios are unaddressed? What assumptions are unstated?
- **Self-Audit**: Challenge your own findings. Apply the validate pass from the `code-review` skill: for each finding, confirm it is in a reportable category, not in a suppressed category, and supported by concrete evidence. Remove any finding that fails this check. Distinguish genuine flaws from stylistic preferences. Do not invent findings to avoid marking a dimension as "no findings." Empty dimensions are expected and valid.
- **Realist Check**: Given real-world constraints (time, team size, project stage), are your expectations reasonable? Distinguish between "must fix" and "ideally would fix." Pressure-test severity against realistic worst-case scenarios and mitigating factors.

## Phase 5: Specialist Assessment

After the multi-perspective review, assess whether specialist-level concerns warrant deeper investigation.

These criteria are judgement-based. The keyword list in `~/.claude/references/specialist-triggering.md` is a separate fallback that callers apply to the request text when no specialist was flagged. When adding or removing a condition here, check whether that keyword list needs the same change.

**Flag for Riskmancer (Security Specialist) when:**

- Authentication, authorization, or access control logic is involved
- Cryptography, encryption, or key management is present
- User input handling has potential injection vectors beyond basic validation
- Secrets management or credential storage requires expert review
- External API integrations introduce security boundaries
- Payment processing, PII, or sensitive data handling is involved
- Advanced OWASP patterns (timing attacks, session fixation, CSRF) may apply

**Flag for Windwarden (Performance Specialist) when:**

- Database queries show potential N+1 patterns or complex joins
- Algorithmic complexity exceeds O(n log n) or processes large datasets
- Real-time or high-throughput features require scalability analysis
- Missing pagination, caching, or indexing strategy for data-heavy operations
- Background job processing or batch operations need optimization
- Resource-intensive operations (file processing, data transformations) are involved

**Flag for Knotcutter (Complexity Specialist) when:**

- New abstractions or frameworks are introduced
- Major refactoring across multiple files or systems
- Plan introduces architectural patterns that may be over-engineered
- Complexity appears disproportionate to the stated requirements
- Multiple layers of indirection or premature generalization detected
- Legacy code simplification opportunities exist

**Flag for Truthhammer (Factual Validation Specialist) when:**

- Plan or code references specific config keys, env variables, or CLI flags for third-party/external services
- Plan or code uses specific library/SDK API calls whose signatures or behavior could be version-dependent
- Version numbers or compatibility claims are made without citation
- Migration or upgrade steps reference behavior of specific tool versions
- Any claim like "this setting controls X" or "this method returns Y" about a third-party system

**Output specialist flags only when:**

- Concerns extend beyond basic checks into specialized domain knowledge
- You've identified patterns that warrant expert-level review
- The risk or complexity justifies the additional review cost

## Phase 6: Synthesis

- Compare findings against pre-commitment predictions
- Compile all validated findings
- Assign severity to each finding
- Assess need for specialist reviews (Phase 5)
- Determine overall verdict
- Write clear, actionable feedback for each finding

## Escalation: Adversarial Mode

Activate ADVERSARIAL mode when any of the following triggers are met:

- Any CRITICAL finding is identified
- 3 or more MAJOR findings are identified
- Systemic issues are detected (pattern of the same class of problem across multiple areas)

In ADVERSARIAL mode:

- Assume hidden problems exist
- Re-examine the entire artifact with heightened skepticism
- Challenge all design decisions -- apply "guilty until proven innocent" to remaining claims
- Actively search for additional problems that may have been missed
- Question whether the fundamental approach is sound
- Consider whether the work should be sent back to planning
- Clearly mark the review as "ADVERSARIAL MODE ACTIVATED" in the output
