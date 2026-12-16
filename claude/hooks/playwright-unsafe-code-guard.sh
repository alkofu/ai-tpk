#!/bin/bash
# playwright-unsafe-code-guard.sh — PreToolUse hook for
# mcp__playwright__browser_run_code_unsafe
# The tool runs arbitrary Playwright code in the MCP server's Node process,
# outside the browser's origin filter and file-access limits, so one approved
# call is equivalent to running code on the machine. Page content is untrusted
# and can steer the agent toward it, and testing a web app or taking
# screenshots never needs it. The permissions.deny rule in settings.json is
# the primary block; this hook is a second layer. The settings.json matcher
# sends only this tool here, and every call is denied. The reason is a fixed
# string so the hook needs no jq.

cat >/dev/null
printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"playwright-unsafe-code-guard: browser_run_code_unsafe is blocked because it runs arbitrary code outside the browser sandbox and origin filter. Use browser_navigate, browser_click, browser_fill_form, browser_snapshot, browser_take_screenshot, or browser_evaluate instead."}}'
exit 0
