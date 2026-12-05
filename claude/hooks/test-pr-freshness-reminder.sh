#!/usr/bin/env bash
# test-pr-freshness-reminder.sh — Shell test harness for pr-freshness-reminder.sh
# Feeds PostToolUse payloads to the hook with stub git and gh on PATH and
# asserts whether a reminder is emitted.
# Usage: bash claude/hooks/test-pr-freshness-reminder.sh  (from repo root)
# Exits 1 if any test fails.

set -Euo pipefail

HOOK="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/pr-freshness-reminder.sh"

if [[ ! -f "$HOOK" ]]; then
  printf 'ERROR: Hook not found at %s\n' "$HOOK" >&2
  exit 1
fi

STUB_DIR=$(mktemp -d)
trap 'rm -rf -- "$STUB_DIR"' EXIT

mkdir -p "$STUB_DIR/bin-pr" "$STUB_DIR/bin-empty"

# Stub git: `git -C <dir> branch --show-current` prints a branch name.
for d in bin-pr bin-empty; do
  cat >"$STUB_DIR/$d/git" <<'STUB'
#!/bin/sh
printf 'feat/example\n'
STUB
  chmod +x "$STUB_DIR/$d/git"
done

# Stub gh with an open PR, and one with none.
cat >"$STUB_DIR/bin-pr/gh" <<'STUB'
#!/bin/sh
printf '[{"number":42,"title":"feat(x): add y"}]\n'
STUB
cat >"$STUB_DIR/bin-empty/gh" <<'STUB'
#!/bin/sh
printf '[]\n'
STUB
chmod +x "$STUB_DIR/bin-pr/gh" "$STUB_DIR/bin-empty/gh"

PASS=0
FAIL=0

# test_case DESCRIPTION COMMAND EXPECTED STUB_BIN [TOOL_NAME]
# EXPECTED is one of: remind | stack | silent
test_case() {
  local -r desc="$1" command="$2" expected="$3" bin="$4" tool="${5:-Bash}"
  local payload output actual
  payload=$(jq -cn --arg t "$tool" --arg c "$command" --arg d "$STUB_DIR" \
    '{tool_name: $t, tool_input: {command: $c}, cwd: $d}')
  output=$(printf '%s' "$payload" | PATH="$STUB_DIR/$bin:$PATH" bash "$HOOK")

  if [[ -z "$output" ]]; then
    actual="silent"
  elif printf '%s' "$output" | jq -e '.hookSpecificOutput.additionalContext | test("gh stack push")' >/dev/null; then
    actual="stack"
  elif printf '%s' "$output" | jq -e '.hookSpecificOutput.additionalContext | test("PR #42")' >/dev/null; then
    actual="remind"
  else
    actual="unexpected: $output"
  fi

  if [[ "$actual" == "$expected" ]]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    printf 'FAIL: %s (expected %s, got %s)\n' "$desc" "$expected" "$actual"
  fi
}

test_case "plain git push with open PR" "git push" remind bin-pr
test_case "git push with flags" "git push --force-with-lease origin feat/example" remind bin-pr
test_case "git -C push" "git -C /tmp push -u origin feat/example" remind bin-pr
test_case "git push after separator" "cd repo; git push" remind bin-pr
test_case "gh stack push" "gh stack push" stack bin-pr
test_case "gh stack submit --auto" "gh stack submit --auto" stack bin-pr
test_case "gh stack sync" "gh stack sync" stack bin-pr
test_case "git push without PR" "git push" silent bin-empty
test_case "git pull is ignored" "git pull origin main" silent bin-pr
test_case "git push prefix word is ignored" "git pushed" silent bin-pr
test_case "git status is ignored" "git status" silent bin-pr
test_case "gh stack view is ignored" "gh stack view" silent bin-pr
test_case "gh pr edit is ignored" "gh pr edit 42 --title x" silent bin-pr
test_case "non-Bash tool is ignored" "git push" silent bin-pr Edit

printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
