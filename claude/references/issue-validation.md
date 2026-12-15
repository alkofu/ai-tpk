# Issue Validation

The shared evaluation applied to a fetched GitHub issue before any work starts. Callers: the `validate-issue` skill (guards and fetch, then this evaluation), and the `/feature-issue` and `/bug-issue` commands (their own guards and fetch, then this evaluation). This file is the single source for the three dimensions, the check budget, the verdicts, and the report format. Each caller owns what happens after the verdict.

The evaluation is read-only. It never edits files, creates branches or worktrees, commits, or comments on the issue.

## Inputs

The `gh issue view --json title,body,labels,number,url,comments,state` result, with the comments read as well as the body (a comment may record a fix, a retraction, or a decision), and the current checkout's branch and short SHA (`git rev-parse --abbrev-ref HEAD`, `git rev-parse --short HEAD`).

An empty body is a finding, not an error: validate from the title and comments and say so in the report.

## Check budget

At most **5 checks** in total, where a check is one Read, Grep, Glob, or `git log`/`git show` call. Fetching the issue, recording the branch and SHA, and reading this reference do not count. Spend the checks on the claims that matter most. A key claim that could not be checked within the budget is reported as unchecked, never guessed.

## Dimensions

1. **Staleness.** Take the file paths, symbol names, and error or pattern excerpts that the issue says **currently exist**, and confirm each still exists and the described situation still holds. A path, file, or symbol the issue **proposes to create** is not a discrepancy when missing; for those, check only that the parent directory or the convention they would follow exists. A `CLOSED` issue, or one whose described problem is already fixed in the code or by a comment, is stale.
   - **Bug issues** (a `bug` label, or an issue that describes a defect): also scan `git log --oneline -n 50` for an obvious fix commit. This one extra call does not count toward the budget.
2. **Fact-check.** Compare factual claims with the code: snippets against the actual source, quoted error messages against what the code produces, file paths against the filesystem, behavior descriptions against the code flow. Record each meaningful discrepancy.
3. **Concerns.** Judge whether the approach or framing is sound; for bug issues, whether the stated root cause and proposed fix are sound. Report only meaningful concerns: a conflicting architecture, a root cause that is wrong, a proposed fix that addresses the wrong problem, or a missing constraint. Do not list style preferences.

## Verdict

Choose exactly one. Apply the rows in this order and take the first that matches.

| Verdict | When | Meaning for the caller |
|---|---|---|
| `stale` | The issue was true but is now resolved: it is `CLOSED`, or the described problem is already fixed or already implemented (including by a visible fix commit). | Nothing to implement. |
| `incorrect` | A claim was not true as written: wrong paths, wrong snippet, wrong behavior, or a premise the code contradicts, in a way that would send implementation the wrong way. | The facts need correcting. The caller may let the user proceed with the corrected facts. |
| `needs-decision` | The issue is `OPEN` and accurate, but a person must decide something before code is written: an approach fork, a conflicting requirement, a concern that changes the approach or scope, or a key claim that could not be checked within the budget. | Ask the user the listed questions. |
| `valid` | The issue is `OPEN`, the checked claims are confirmed in code, there are no factual errors that would misdirect implementation, and there are no concerns that change the approach or scope. | Safe to proceed. |

A minor concern, or a minor factual slip that would not misdirect the work, does not block `valid`; list it under Concerns or Fact-check. When a key claim could not be checked within the budget, the verdict is `needs-decision` and the first decision question asks whether to proceed without checking it.

## Report format

Every line except "Decisions needed" is always present; use the fallback text for a line with nothing to report. "Decisions needed" appears whenever there are decisions, and is required for `needs-decision`.

```
## Verdict: <valid | stale | incorrect | needs-decision>

**Issue:** #<number> — <title> (<url>) — state: <OPEN|CLOSED>
**Labels:** <comma-separated labels, or "none">
**Checked against:** <branch> @ <short SHA>

**Staleness:** <one sentence with evidence, or "none found">
**Fact-check:** <one line per discrepancy as "<claim> — actual: <what the code shows> (<evidence>)", or "facts check out">
**Concerns:** <one line per meaningful concern, or "none">

**Decisions needed:**
1. <question> — options: <A> / <B> — <one-line tradeoff for each>
```

Evidence is a `file:line` you read. A staleness finding based on a `CLOSED` state or on a comment cites the state or the comment URL instead.
