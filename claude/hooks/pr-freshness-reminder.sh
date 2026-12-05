#!/usr/bin/env bash
# pr-freshness-reminder.sh — PostToolUse hook for Bash
# After a push (`git push`, `gh stack push|submit|sync`) from a branch that has
# an open GitHub PR, reminds the agent to re-check the PR's title and
# description against what the PR now contains, per the open-pull-request
# skill's "Keeping the PR current" section. Two channels:
#   - additionalContext: the instruction the agent acts on;
#   - systemMessage: a one-line notice shown to the user.
# Fails open (silent, exit 0) when jq, git, or gh is unavailable, the branch
# cannot be determined, or no open PR exists: this is a reminder, not a gate.

set -Eeuo pipefail

for cmd in jq git gh; do
  command -v "$cmd" >/dev/null 2>&1 || exit 0
done

PAYLOAD=$(cat)

TOOL_NAME=$(printf '%s' "$PAYLOAD" | jq -r '.tool_name // ""' 2>/dev/null) || exit 0
[[ "$TOOL_NAME" == "Bash" ]] || exit 0

COMMAND=$(printf '%s' "$PAYLOAD" | jq -r '.tool_input.command // ""' 2>/dev/null) || exit 0
WORK_DIR=$(printf '%s' "$PAYLOAD" | jq -r '.cwd // ""' 2>/dev/null) || exit 0

# Command-boundary prefix: start of string or a shell separator.
readonly SEP='(^|[;&|(]|[[:space:]])'
readonly GIT_PUSH_RE="${SEP}git[[:space:]]+(-C[[:space:]]+([^[:space:];&|]+)[[:space:]]+)?push([[:space:]]|$)"
readonly STACK_PUSH_RE="${SEP}gh[[:space:]]+stack[[:space:]]+(push|submit|sync)([[:space:]]|$)"

IS_STACK=false
if [[ "$COMMAND" =~ $GIT_PUSH_RE ]]; then
  # `git -C <dir> push` pushes from <dir>, not from the session cwd.
  if [[ -n "${BASH_REMATCH[3]:-}" ]]; then
    C_DIR="${BASH_REMATCH[3]}"
    C_DIR="${C_DIR%\"}"
    C_DIR="${C_DIR#\"}"
    if [[ "$C_DIR" == /* ]]; then
      WORK_DIR="$C_DIR"
    else
      WORK_DIR="${WORK_DIR:-.}/$C_DIR"
    fi
  fi
elif [[ "$COMMAND" =~ $STACK_PUSH_RE ]]; then
  IS_STACK=true
else
  exit 0
fi

[[ -n "$WORK_DIR" && -d "$WORK_DIR" ]] || WORK_DIR="."

BRANCH=$(git -C "$WORK_DIR" branch --show-current 2>/dev/null) || exit 0
[[ -n "$BRANCH" ]] || exit 0

PR_JSON=$(cd -- "$WORK_DIR" && gh pr list --head "$BRANCH" --state open --json number,title --limit 1 2>/dev/null) || exit 0
PR_NUM=$(printf '%s' "$PR_JSON" | jq -r '.[0].number // empty' 2>/dev/null) || exit 0
[[ -n "$PR_NUM" ]] || exit 0
PR_TITLE=$(printf '%s' "$PR_JSON" | jq -r '.[0].title // ""' 2>/dev/null) || PR_TITLE=""

if [[ "$IS_STACK" == "true" ]]; then
  CONTEXT="pr-freshness-reminder: a gh stack push just updated PRs in a stack (current branch '$BRANCH' has open PR #$PR_NUM \"$PR_TITLE\"). Before reporting the work done, apply the open-pull-request skill's \"Keeping the PR current\" section to every PR in the stack whose content changed: compare each PR's title and body (gh pr view <PR> --json title,body) with its commits and diff against its base branch, and update them with gh pr edit <PR> --title ... --body-file - if they no longer honestly describe the PR. If nothing is stale, change nothing."
  NOTICE="Pushed stack (PR #$PR_NUM on '$BRANCH'): agent will re-check PR titles and descriptions."
else
  CONTEXT="pr-freshness-reminder: branch '$BRANCH' was just pushed and has open PR #$PR_NUM \"$PR_TITLE\". Before reporting the work done, apply the open-pull-request skill's \"Keeping the PR current\" section: compare the PR's title and body (gh pr view $PR_NUM --json title,body) with its commits and diff against its base branch, and update them with gh pr edit $PR_NUM --title ... --body-file - if they no longer honestly describe the PR. If the PR now does more than one job, tell the user and propose splitting it into a gh stack. If nothing is stale, change nothing."
  NOTICE="Pushed to PR #$PR_NUM: agent will re-check its title and description."
fi

jq -cn --arg ctx "$CONTEXT" --arg msg "$NOTICE" \
  '{systemMessage: $msg, hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $ctx}}'
exit 0
