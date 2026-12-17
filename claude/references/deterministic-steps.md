# Deterministic Steps — Shared Reference

This file is the authoritative rule for where a deterministic step lives in an agent, skill, or reference file. Read it before writing or editing any instruction file that tells an agent to do work.

## Rule

If a step is deterministic (the same input always produces the same output, with no judgment involved), put it in a script and have the instruction call the script. Keep judgment calls in the prose.

- **User-scope scripts** are authored in the source repo's `claude/scripts/` directory, which `install.sh` copies to `~/.claude/scripts/`. Instructions call them by the installed path, and each script must run with no repo present.
- **Repo-scope scripts** live in the repo's `.claude/scripts/`. Instructions in that repo call them by repo-relative path, and they are active only while that repo is checked out.
- **Prose** states what the judgment is, what inputs it needs, and what to do with the script's output.

## How to Apply

1. Split the step into its judgment part and its mechanical part.
2. Write the mechanical part as a script. Give it arguments, print the result to stdout, and exit non-zero on failure.
3. In the instruction, name the script and its arguments, and say what to do with stdout and with a failure.
4. Leave the judgment part in prose, with the criteria the agent uses to decide.

Example: creating a worktree branch needs judgment to choose the commit prefix (`feat/`, `fix/`, and so on) and a deterministic transform to turn the description into a slug. The prose covers the prefix; `slugify.sh` covers the transform.

## When Prose Is the Right Choice

- The step needs judgment about intent, scope, or trade-offs.
- The mechanics vary per case and a script would need a branch for every case.
- The step is a one-line command the agent already runs reliably.

## Why

Prose for a deterministic step drifts between runs: the same instruction can produce different slugs, flags, or formats. A script returns the same result every time, costs no reasoning tokens, and can be tested in isolation.
