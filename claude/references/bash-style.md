# Bash Style — Shared Reference

This file defines the required Bash command style for all agents. It is the authoritative source for these rules. Agents that use the Bash tool must follow them without exception.

The `permission-learn.sh` PermissionRequest hook in `~/.claude/settings.json` enforces the rules marked below. Each rule exists so that Bash calls are auto-approved and unattended agent runs never stop at a permission dialog.

## Rule: No Compound Commands

Never chain commands with `&&` or `;`. Issue each command as a separate, standalone Bash call.

**Enforcement:** the hook denies any compound command and tells the agent to split it into separate calls.

Use a pipe (`|`) only to transform data (feeding one command's output into a filter). Do not use a pipe as sequential control flow.

**Wrong — sequential chaining:**

```bash
mkdir -p foo && cd foo && git init
```

**Right:** three separate Bash calls:
1. `mkdir -p foo`
2. `cd foo`
3. `git init`

**Wrong — pipe as control flow:**

```bash
git pull | grep "Already up to date"
```

**Right:** prefer a tool-native flag over a pipe, for example `git log --oneline -5` instead of `git log | head -5`.

**Acceptable — pipe for data transformation with no tool-native alternative:**

```bash
grep "ERROR" app.log | wc -l
```

## Rule: No Process Substitution

Never use process substitution (`<(cmd)` or `>(cmd)`). Each substitution spawns a subshell that Claude Code treats as a separate command, which triggers an extra permission request per substitution. Use temporary files instead.

**Enforcement:** the hook denies any command containing `<(` or `>(` outside quoted strings.

**Wrong:**

```bash
diff <(sort file1.txt) <(sort file2.txt)
```

**Right:** three separate Bash calls using temp files:
1. `sort file1.txt > /tmp/sorted1.txt`
2. `sort file2.txt > /tmp/sorted2.txt`
3. `diff /tmp/sorted1.txt /tmp/sorted2.txt`

## Rule: No `--no-verify` on Git Commands

Do not use `git commit --no-verify`, `git commit -n`, or `git push --no-verify`. These flags bypass pre-commit hooks and disable safety checks (lint, secrets scanning, message format validation).

If a pre-commit or pre-push hook fails, investigate and fix the underlying issue.

**Enforcement:** the hook denies these commands before execution.

## Rule: No Command Substitution (`$(...)`)

Never put `$(` anywhere in a Bash call: not in a commit message, not in a redirect target, not in an argument, not in a variable assignment. Any `$(` token blocks auto-approval in the hook, so the call falls through to a manual permission dialog. It is not a hard deny, because the dialog still allows manual approval, but it breaks unattended operation.

When a value must come from a command, run that command in a prior Bash call, read the literal result from the tool output, and inline the literal in the next call. Shell variables do not persist between Bash calls, so the agent, not the shell, carries the value.

If the value is only needed by the next step, keep it in the agent's context instead of writing it to a file.

### In git commits

Pass the message with repeated `-m` flags on a single `git commit`. Git turns each `-m` value into a separate paragraph.

Do not use `$(cat <<'EOF' ... EOF)` or a heredoc temp file with `git commit -F`. The temp-file pattern fails three ways: `cat` is not auto-approved, the `>` redirection blocks auto-approval, and the multi-line heredoc body triggers the compound-command deny.

**Wrong:**

```bash
git commit -m "$(cat <<'EOF'
feat(api): add batch endpoint

Implements batch processing for bulk operations.
EOF
)"
```

**Right:** subject, body, and footer as separate `-m` values:

```bash
git commit -m "feat(api): add batch endpoint" -m "Implements batch processing for bulk operations." -m "BREAKING CHANGE: removes legacy single-item endpoint"
```

### In redirect targets

The same rule applies to the right-hand side of `>`, `>>`, `<`, or any other redirect operator.

**Wrong:**

```bash
git log --oneline > $(git rev-parse --show-toplevel)/out.log
```

**Right — Write tool (preferred):** use the `Write` tool instead of shell redirection for file creation. It is auto-approved for `~/.ai-tpk/` paths (via `Write(~/.ai-tpk/**)` in `allowedTools`) and issues no shell command.

**Right — literal path from a prior Bash call**, when the Write tool does not apply (for example, capturing stderr or writing outside `~/.ai-tpk/`):

```bash
# Call 1 — read only: capture the path
git rev-parse --show-toplevel
# → /Users/example/my-repo   (read from tool output)

# Call 2 — write: use the literal path, not $(...)
git log --oneline > /Users/example/my-repo/out.log
```

## Rule: No awk/sed for Line-Range File Reads

Do not use `awk` or `sed` to read a range of lines from a file, for example `awk 'NR>=10 && NR<=20' file.txt`, `sed -n '10,20p' file.txt`, or `sed -n '10p' file.txt`. Use the Read tool with `offset` and `limit` instead.

`awk` and `sed` are excluded from `allowedTools` because one invocation can read, write, or modify any file, so the hook cannot tell a safe line-range read from a file modification. Every `awk` or `sed` call therefore opens a manual permission dialog.

`offset` is the first line to read (1-based), and `limit` is the number of lines to return, not the end line. To read lines 10–20, use:

```text
Read(file_path: "/abs/path/to/file.txt", offset: 10, limit: 11)
```

## Applies To

All agents with Bash tool access: Bitsmith, Dungeonmaster, Knotcutter, Pathfinder, Quill, Riskmancer, Ruinor, Tracebloom, Truthhammer, Windwarden.
