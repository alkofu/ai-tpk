#!/usr/bin/env bash
# session-start.sh -- Shows the pending-items nudge. On resume: restores previously stored session title. On fresh start: resets tab to neutral default.
# Fires on: SessionStart (synchronous; registered without "async" in claude/settings.json)
# Installed to: ~/.claude/hooks/session-start.sh

# Emit a systemMessage JSON nudge when learning-loop items are waiting for review,
# so the user sees it. Plain stdout from a SessionStart hook only reaches the model.
# Counts open everwise lessons and task-observer observations whose filenames match
# the review-observations pattern. A lesson is open only when every record with its
# lesson_id has status "open"; malformed JSONL lines are skipped. A skill reaching the
# issue-filing threshold is flagged; the general group ("none") never is.
# Prints nothing when both counts are zero, when jq is unavailable, or after a
# compaction (source "compact"), where the user has already seen the nudge.
# Arguments: $1 - the SessionStart payload JSON
_print_pending_nudge() {
  command -v jq >/dev/null 2>&1 || return 0

  local start_source
  start_source=$(printf '%s' "$1" | jq -r '.source // ""' 2>/dev/null)
  [ "$start_source" = "compact" ] && return 0

  local obs_dir="$HOME/.ai-tpk/observations"
  local lessons_dir="$HOME/.ai-tpk/lessons"
  local threshold=3
  local pattern='^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}-[0-9]+-[a-z0-9-]+\.md$'
  local obs=0 lessons=0 hits=0 f base
  local -a valid=()

  for f in "$obs_dir"/*.md; do
    [ -f "$f" ] || continue
    base=${f##*/}
    if [[ $base =~ $pattern ]]; then
      valid+=("$f")
      obs=$((obs + 1))
    fi
  done

  lessons=$(cat "$lessons_dir"/recurring.jsonl "$lessons_dir"/candidates.jsonl 2>/dev/null \
    | jq -R 'fromjson? // empty' 2>/dev/null \
    | jq -s '[.[] | objects | select(.lesson_id | type == "string")]
      | group_by(.lesson_id) | map(select(all(.[]; .status == "open"))) | length' 2>/dev/null)
  [[ $lessons =~ ^[0-9]+$ ]] || lessons=0

  if [ "$obs" -eq 0 ] && [ "$lessons" -eq 0 ]; then
    return 0
  fi

  if [ "$obs" -gt 0 ]; then
    hits=$(grep -h '^affected_skill:' "${valid[@]}" 2>/dev/null \
      | sed -E 's/^affected_skill:[[:space:]]*//' | tr -d "\"' " \
      | grep -v -E '^(none)?$' | sort | uniq -c \
      | awk -v t="$threshold" '$1 >= t' | wc -l | tr -d ' ')
  fi

  local line="[ai-tpk] ${obs} pending observation(s), ${lessons} open lesson(s)."
  if [ "$hits" -gt 0 ]; then
    line="$line ${hits} skill(s) reached the ${threshold}-occurrence threshold for a GitHub issue."
  fi
  line="$line Run /review-observations to review them."
  jq -nc --arg m "$line" '{systemMessage: $m}'
}

# Read payload from stdin (2-second timeout)
read -r -t 2 STDIN_DATA 2>/dev/null || true
[ -z "$STDIN_DATA" ] && STDIN_DATA='{}'

_print_pending_nudge "$STDIN_DATA"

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
