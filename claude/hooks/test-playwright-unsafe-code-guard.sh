#!/bin/bash
# test-playwright-unsafe-code-guard.sh — Shell test harness for
# playwright-unsafe-code-guard.sh
# Feeds PreToolUse payloads to the hook and asserts that each call is denied
# with valid JSON, including when jq is not on PATH, and checks that
# claude/settings.json wires the hook and the related deny rules.
# Usage: bash claude/hooks/test-playwright-unsafe-code-guard.sh  (from repo root)
# Exits 1 if any test fails.

HOOK="$(cd "$(dirname "$0")" && pwd)/playwright-unsafe-code-guard.sh"

if [ ! -f "$HOOK" ]; then
  printf 'ERROR: Hook not found at %s\n' "$HOOK"
  exit 1
fi

PASS=0
FAIL=0

# test_case DESCRIPTION JSON_PAYLOAD [PATH_OVERRIDE]
test_case() {
  local description="$1"
  local payload="$2"
  local test_path="${3:-$PATH}"

  local output
  output=$(printf '%s' "$payload" | PATH="$test_path" bash "$HOOK" 2>/dev/null)

  if printf '%s' "$output" | jq -e '.hookSpecificOutput.permissionDecision == "deny"' >/dev/null 2>&1; then
    printf 'PASS  %s\n' "$description"
    PASS=$((PASS + 1))
  else
    printf 'FAIL  %s\n' "$description"
    printf '      output=%s\n' "$output"
    FAIL=$((FAIL + 1))
  fi
}

test_case 'run_code_unsafe with inline code is denied' \
  '{"hook_event_name":"PreToolUse","tool_name":"mcp__playwright__browser_run_code_unsafe","tool_input":{"code":"async (page) => page.title()"}}'

test_case 'run_code_unsafe with a filename is denied' \
  '{"hook_event_name":"PreToolUse","tool_name":"mcp__playwright__browser_run_code_unsafe","tool_input":{"filename":"script.js"}}'

test_case 'empty payload is denied' ''

# The hook must not depend on jq: run it with a PATH that has bash and cat only.
NO_JQ_DIR=$(mktemp -d)
trap 'rm -rf "$NO_JQ_DIR"' EXIT
ln -s "$(command -v bash)" "$NO_JQ_DIR/bash"
ln -s "$(command -v cat)" "$NO_JQ_DIR/cat"
test_case 'denied without jq on PATH' \
  '{"tool_name":"mcp__playwright__browser_run_code_unsafe","tool_input":{}}' \
  "$NO_JQ_DIR"

# settings_case DESCRIPTION JQ_FILTER — asserts a property of claude/settings.json,
# so a typo in the tool name in the matcher or the deny rule is caught.
SETTINGS="$(cd "$(dirname "$0")/.." && pwd)/settings.json"
settings_case() {
  local description="$1"
  local filter="$2"
  if jq -e "$filter" "$SETTINGS" >/dev/null 2>&1; then
    printf 'PASS  %s\n' "$description"
    PASS=$((PASS + 1))
  else
    printf 'FAIL  %s\n' "$description"
    FAIL=$((FAIL + 1))
  fi
}

settings_case 'settings.json runs the hook for browser_run_code_unsafe' \
  '[.hooks.PreToolUse[] | select(.matcher == "mcp__playwright__browser_run_code_unsafe") | .hooks[].command] | any(test("playwright-unsafe-code-guard\\.sh"))'

settings_case 'settings.json denies browser_run_code_unsafe' \
  '.permissions.deny | index("mcp__playwright__browser_run_code_unsafe") != null'

settings_case 'settings.json runs the navigate guard for browser_navigate and browser_tabs' \
  '[.hooks.PreToolUse[] | select(.matcher == "mcp__playwright__browser_navigate|mcp__playwright__browser_tabs") | .hooks[].command] | any(test("playwright-navigate-guard\\.sh"))'

# shellcheck disable=SC2016 # $d and $r are jq variables, not shell ones
settings_case 'settings.json denies Edit of the files that hold the browser limits' \
  '.permissions.deny as $d | ["Edit(~/.config/tpk/browser-allowed-origins)", "Edit(~/.claude/wrappers/mcp-playwright.sh)", "Edit(~/.claude/hooks/playwright-unsafe-code-guard.sh)", "Edit(~/.claude/hooks/playwright-navigate-guard.sh)", "Edit(~/.npm/_npx/**)", "Edit(~/.claude.json)"] | all(. as $r | $d | index($r) != null)'

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
