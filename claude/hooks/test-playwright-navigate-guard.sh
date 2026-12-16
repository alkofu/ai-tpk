#!/bin/bash
# test-playwright-navigate-guard.sh — Shell test harness for
# playwright-navigate-guard.sh
# Feeds PreToolUse payloads to the hook and asserts that http(s) URLs and calls
# without a url get no decision, and that every other URL is denied with valid
# JSON, including when jq is not on PATH.
# Usage: bash claude/hooks/test-playwright-navigate-guard.sh  (from repo root)
# Exits 1 if any test fails.

HOOK="$(cd "$(dirname "$0")" && pwd)/playwright-navigate-guard.sh"

if [ ! -f "$HOOK" ]; then
  printf 'ERROR: Hook not found at %s\n' "$HOOK"
  exit 1
fi

PASS=0
FAIL=0

# run_hook JSON_PAYLOAD [PATH_OVERRIDE] — prints the hook's stdout
run_hook() {
  printf '%s' "$1" | PATH="${2:-$PATH}" bash "$HOOK" 2>/dev/null
}

record() {
  if [ "$1" = ok ]; then
    printf 'PASS  %s\n' "$2"
    PASS=$((PASS + 1))
  else
    printf 'FAIL  %s\n' "$2"
    printf '      output=%s\n' "$3"
    FAIL=$((FAIL + 1))
  fi
}

# expect_allow DESCRIPTION TOOL TOOL_INPUT_JSON — no output means no decision
expect_allow() {
  local output
  output=$(run_hook "{\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"mcp__playwright__$2\",\"tool_input\":$3}")
  if [ -z "$output" ]; then record ok "$1"; else record fail "$1" "$output"; fi
}

# expect_deny DESCRIPTION TOOL TOOL_INPUT_JSON [PATH_OVERRIDE]
expect_deny() {
  local output
  output=$(run_hook "{\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"mcp__playwright__$2\",\"tool_input\":$3}" "$4")
  if printf '%s' "$output" | jq -e '.hookSpecificOutput.permissionDecision == "deny"' >/dev/null 2>&1; then
    record ok "$1"
  else
    record fail "$1" "$output"
  fi
}

expect_allow 'http URL is allowed' browser_navigate '{"url":"http://localhost:3000/"}'
expect_allow 'https URL is allowed' browser_navigate '{"url":"https://127.0.0.1:8443/login"}'
expect_allow 'upper-case scheme is allowed' browser_navigate '{"url":"HTTP://localhost/"}'
expect_allow 'whitespace around the colon is allowed' browser_navigate '{"url" : "http://localhost/"}'
expect_allow 'browser_tabs list has no url' browser_tabs '{"action":"list"}'
expect_allow 'browser_tabs new without url' browser_tabs '{"action":"new"}'
expect_allow 'browser_tabs new with an http url' browser_tabs '{"action":"new","url":"http://localhost/"}'

expect_deny 'chrome:// is denied' browser_navigate '{"url":"chrome://version"}'
expect_deny 'data: is denied' browser_navigate '{"url":"data:text/html,<b>x</b>"}'
expect_deny 'javascript: is denied' browser_navigate '{"url":"javascript:alert(1)"}'
expect_deny 'file: is denied' browser_navigate '{"url":"file:///etc/passwd"}'
expect_deny 'about:blank is denied' browser_navigate '{"url":"about:blank"}'
expect_deny 'a URL without a scheme is denied' browser_navigate '{"url":"localhost:3000"}'
# A JSON unicode escape for the leading "h" of http (backslash built at run time).
BS=$(printf '\x5c')
expect_deny 'an escaped scheme is denied' browser_navigate "{\"url\":\"${BS}u0068ttp://localhost/\"}"
expect_deny 'a null url is denied' browser_navigate '{"url":null}'
expect_deny 'browser_tabs new with chrome:// is denied' browser_tabs '{"action":"new","url":"chrome://settings"}'

# The hook must not depend on jq: run it with a PATH that has bash and cat only.
NO_JQ_DIR=$(mktemp -d)
trap 'rm -rf "$NO_JQ_DIR"' EXIT
ln -s "$(command -v bash)" "$NO_JQ_DIR/bash"
ln -s "$(command -v cat)" "$NO_JQ_DIR/cat"
expect_deny 'denied without jq on PATH' browser_navigate '{"url":"chrome://version"}' "$NO_JQ_DIR"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
