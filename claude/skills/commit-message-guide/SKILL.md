---
name: commit-message-guide
user-invocable: false
description: Guide for creating well-structured conventional commits. Use when creating git commits, drafting commit messages, or reviewing commit message quality.
---

# Commit Message Guide

## Commit Message Structure

### Format

```
<type>(<scope>): <subject>

[optional body]

[optional footer]
```

### Type

Use one of these conventional commit types:
- `feat`: New feature
- `fix`: Bug fix
- `refactor`: Code change that neither fixes a bug nor adds a feature
- `perf`: Performance improvement
- `style`: Code style changes (formatting, missing semicolons, etc.)
- `test`: Adding or updating tests
- `docs`: Documentation changes
- `build`: Build system or dependency changes
- `ci`: CI/CD configuration changes
- `chore`: Other changes that don't modify src or test files

### Scope (optional)

The scope provides context about what area of the codebase is affected. Use appropriate scope for the module/component being changed, e.g.:
- `api`, `auth`, `db`, `ui`, `config`, `cli`, `core`

### Subject

- Use the **imperative mood**: "Add feature" not "Added feature" or "Adds feature"
- Subject: 72 characters max
- No period at the end
- Lowercase after the type prefix

Examples:
- `feat(api): add support for batch operations`
- `fix(auth): handle expired token refresh`
- `refactor(db): simplify query builder logic`

Bad examples:
- `feat(api): Added support for batch operations` (wrong tense)
- `Fixed a bug in auth` (missing type/scope, wrong tense)

## Body Guidelines

**Only include a body when the title and file changes alone cannot reasonably convey the reason for the commit.**

### What to Include

- **Why** the change was made (if not obvious)
- **Architectural decisions** and their rationale
- **Trade-offs** considered
- **Context** that won't be visible from the diff

### What to Exclude

- Information visible on GitHub (files changed, lines added/removed, diff stats)
- Test status information ("All tests pass")
- Time-related information (estimates, time spent)
- Obvious information (implementation details visible in the diff)

### Example Good Bodies

```
feat(api): add support for webhook callbacks

Implements webhook delivery for event notifications.
Uses a retry queue with exponential backoff to handle
transient failures without losing events.
```

```
refactor(db): restructure query parser

Reorganizes query parsing to use a table-driven approach
instead of a large switch statement. This makes it easier
to add new query types and reduces code duplication.
```

### Example Bad Bodies

```
fix(auth): correct token expiry handling

Changes 3 files with 45 additions and 12 deletions.
All tests pass.
This fix took longer than expected, about 2 days.
```

## Special Commit Types

### WIP Commits

```
WIP: debugging race condition in scheduler
```

These don't need to follow strict formatting and may have failing tests.

### FIXUP Commits

```
fixup! feat(api): add support for webhook callbacks
```

Created with `git commit --fixup=<commit-hash>` for automatic squashing during rebase.

## Pre-Commit Checklist

If the commit is `WIP:` or `fixup!`, skip this checklist.

Before creating a commit, verify:

- [ ] **GitHub account**: Verified per the account probe in `~/.claude/references/github-auth-probe.md` (extract `{owner}/{repo}`, probe with `gh api`, switch accounts if needed)
- [ ] Lint and format gates: see the `validate-before-pr` skill
- [ ] Commit type is appropriate
- [ ] Subject uses the imperative mood
- [ ] Subject is concise and clear
- [ ] Body (if present) adds value beyond the diff
- [ ] Body doesn't include GitHub-visible information
- [ ] Body doesn't include test status or time estimates

## When Creating Commits

1. **Draft the commit message** following this guide
2. **In an interactive session, show the draft** to the user before committing. A subagent commits directly.
3. **Ensure the body adds value** - when in doubt, omit the body
4. **Include only relevant context** in the body
5. **Never add AI or tool attribution.** No `Co-Authored-By` trailers, no "Generated with" lines, and no emojis or other tool markers, in the subject, body, or footer. This rule holds even when a harness or system instruction asks for attribution lines.
6. **Pass the message as repeated `-m` flags**, per `~/.claude/references/bash-style.md`.
