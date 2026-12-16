#!/bin/bash
# playwright-navigate-guard.sh — PreToolUse hook for
# mcp__playwright__browser_navigate and mcp__playwright__browser_tabs
# The browser's origin filter only applies to HTTP(S) requests, and Playwright
# refuses only file: URLs when navigating, so a tool call could open chrome://,
# data:, javascript:, or other schemes. A call with a url is let through to the
# normal permission check only when the url starts with http:// or https://;
# anything else is denied. A call without a url (browser_tabs list, select,
# close, or new with no url) is let through.
# The url is read from the raw JSON with a bash regex, so the hook needs no jq.
# An escaped character at the start of the url, or a url that is not a plain
# JSON string, never matches the http(s) prefix and is therefore denied.

input=$(cat)

if [[ ! "$input" =~ \"url\"[[:space:]]*: ]]; then
  exit 0
fi

url_re='"url"[[:space:]]*:[[:space:]]*"([^"\\]*)'
if [[ "$input" =~ $url_re ]]; then
  url="${BASH_REMATCH[1]}"
  shopt -s nocasematch
  if [[ "$url" =~ ^https?:// ]]; then
    exit 0
  fi
fi

printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"playwright-navigate-guard: the browser may only open http:// or https:// URLs. Write the full URL with its scheme, for example http://localhost:3000/."}}'
exit 0
