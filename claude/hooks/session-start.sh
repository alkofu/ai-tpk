#!/usr/bin/env bash
# session-start.sh -- On resume: restores previously stored session title. On fresh start: resets tab to neutral default.
# Fires on: SessionStart (async)
# Installed to: ~/.claude/hooks/session-start.sh

# Print a one-line nudge when learning-loop items are waiting for review.
# Counts task-observer observations and everwise lessons under ~/.ai-tpk.
# Prints nothing when both counts are zero. Observations are flagged when one
# affected skill has reached the issue-filing threshold.
_print_pending_nudge() {
  local obs_dir="$HOME/.ai-tpk/observations"
  local lessons_dir="$HOME/.ai-tpk/lessons"
  local threshold=3
  local obs=0 lessons=0 hits=0 f

  for f in "$obs_dir"/*.md; do
    [ -f "$f" ] && obs=$((obs + 1))
  done

  for f in "$lessons_dir"/recurring.jsonl "$lessons_dir"/candidates.jsonl; do
    if [ -f "$f" ]; then
      lessons=$((lessons + $(grep -c . "$f" 2>/dev/null || true)))
    fi
  done

  if [ "$obs" -eq 0 ] && [ "$lessons" -eq 0 ]; then
    return 0
  fi

  if [ "$obs" -gt 0 ]; then
    hits=$(grep -h '^affected_skill:' "$obs_dir"/*.md 2>/dev/null | sort | uniq -c | awk -v t="$threshold" '$1 >= t' | wc -l | tr -d ' ')
  fi

  local line="[ai-tpk] ${obs} pending observation(s), ${lessons} open lesson(s)."
  if [ "$hits" -gt 0 ]; then
    line="$line ${hits} skill(s) reached the ${threshold}-occurrence threshold for a GitHub issue."
  fi
  printf '%s Run /review-observations to review them.\n' "$line"
}

# Read payload from stdin (2-second timeout)
read -r -t 2 STDIN_DATA 2>/dev/null || true
[ -z "$STDIN_DATA" ] && STDIN_DATA='{}'

_print_pending_nudge

# Require jq
if ! command -v jq &>/dev/null; then
  exit 0
fi

# Parse session_id and cwd from payload
SESSION_ID=$(echo "$STDIN_DATA" | jq -r '.session_id // ""' 2>/dev/null)
if [ -z "$SESSION_ID" ]; then
  exit 0
fi
CWD=$(echo "$STDIN_DATA" | jq -r '.cwd // ""' 2>/dev/null)
CWD="${CWD:-$PWD}"

# Source shared tab-rename library
# shellcheck source=lib-tab-rename.sh
source "$(dirname "$0")/lib-tab-rename.sh"
# shellcheck source=lib-osc-session-metadata.sh
source "$(dirname "$0")/lib-osc-session-metadata.sh"

# Check for --name override via process ancestry (walk up to 3 levels)
if _tab_rename_check_name_override; then
  exit 0
fi

# Emit OSC 6800 session metadata (runs on every SessionStart, regardless of stored-title state)
_osc_session_metadata_emit "$CWD"

# Title restore: check if a stored title exists for this session
TITLE_DIR="$HOME/.claude/session-titles"
TITLE_FILE="$TITLE_DIR/$SESSION_ID"

if [ ! -f "$TITLE_FILE" ]; then
  # No stored title for this session (fresh session, e.g. /new).
  # Reset tab to a neutral default so the previous session's title does not persist.
  # Note: consecutive /new invocations each produce a new SESSION_ID with no stored
  # title, so this branch fires correctly for each fresh start in sequence.
  _tab_rename_detect_terminal
  if [ -z "$TERMINAL" ]; then
    exit 0
  fi
  TITLE=$(_tab_rename_default_title "$CWD")
  if [ -n "$TITLE" ]; then
    _tab_rename_set_title "$TITLE"
  fi
  exit 0
fi

TITLE=$(cat "$TITLE_FILE" 2>/dev/null)
if [ -z "$TITLE" ]; then
  exit 0
fi

# Detect terminal and apply title
_tab_rename_detect_terminal
if [ -z "$TERMINAL" ]; then
  exit 0
fi
_tab_rename_set_title "$TITLE"

exit 0
