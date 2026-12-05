#!/usr/bin/env bash
# model-fit-advisor.sh -- Classifies the first prompt of a session with Haiku, rating both the model tier and the
# effort tier the task needs. A model-tier mismatch blocks the prompt so the user can run /model and resend; a match
# passes. A blocked prompt is saved and replayed as context on the session's next prompt, so the user only has to
# send something like "go" after switching. The effort rating is advisory and is never compared with the session: it goes in the block reason on a
# mismatch, and in the injected context on a match or when the configured model is unknown. A verdict without an
# effort tier is handled as a model-only verdict.
# Fires on: UserPromptSubmit (only acts once per session)
# Installed to: ~/.claude/hooks/model-fit-advisor.sh
#
# Fails open: any missing dependency, error, or unparseable verdict exits 0 with no output.
# Set MODEL_FIT_ADVISOR_DISABLE=1 to turn the hook off without editing settings.

set -Eeuo pipefail

# Recursion guard: the classifier subprocess below must never re-enter this hook
if [[ -n "${MODEL_FIT_ADVISOR_CHILD:-}" || -n "${MODEL_FIT_ADVISOR_DISABLE:-}" ]]; then
  exit 0
fi

if ! command -v jq >/dev/null 2>&1 || ! command -v claude >/dev/null 2>&1; then
  exit 0
fi

STDIN_DATA=$(cat 2>/dev/null || true)
[[ -z "$STDIN_DATA" ]] && exit 0

SESSION_ID=$(printf '%s' "$STDIN_DATA" | jq -r '.session_id // ""' 2>/dev/null || true)
PROMPT=$(printf '%s' "$STDIN_DATA" | jq -r '.prompt // ""' 2>/dev/null || true)
if [[ -z "$SESSION_ID" || -z "$PROMPT" ]]; then
  exit 0
fi

# The session id names a file below, so anything outside a plain identifier is rejected before touching the filesystem.
if [[ ! "$SESSION_ID" =~ ^[A-Za-z0-9._-]+$ ]]; then
  exit 0
fi

# Single-fire guard: one classification per session, including resumed sessions.
# The marker is written before classifying so a failed or slow call is not retried on every prompt.
# A blocked prompt is saved in the marker; the next prompt replays it as context and empties the marker, because a
# blocked prompt never reaches the conversation and is gone once the user switches models.
MARKER_DIR="$HOME/.claude/model-fit-advised"
MARKER_FILE="$MARKER_DIR/$SESSION_ID"
if [[ -e "$MARKER_FILE" ]]; then
  if [[ -s "$MARKER_FILE" ]]; then
    BLOCKED_PROMPT=$(cat "$MARKER_FILE" 2>/dev/null || true)
    : >"$MARKER_FILE" 2>/dev/null || true
    if [[ -n "$BLOCKED_PROMPT" ]]; then
      REPLAY_CONTEXT="[model-fit-advisor] The user's previous prompt was held back before it reached you so they could \
switch models; it is quoted verbatim between the markers below. If the current message asks to go ahead, continue, or \
otherwise does not stand on its own, treat the held-back prompt as the task. If the current message repeats it, ignore \
this note. Otherwise use it as background for the current message.
<<<HELD_BACK_PROMPT
${BLOCKED_PROMPT}
HELD_BACK_PROMPT>>>"
      jq -n --arg ctx "$REPLAY_CONTEXT" \
        '{hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext: $ctx}}'
    fi
  fi
  exit 0
fi
# Slash commands and very short prompts (go, continue, yes) are not tasks. They exit before the marker is written,
# so the session's first real task prompt is still classified.
if [[ "$PROMPT" =~ ^[[:space:]]*/ ]] || ((${#PROMPT} < 15)); then
  exit 0
fi
mkdir -p "$MARKER_DIR" 2>/dev/null || exit 0
touch "$MARKER_FILE" 2>/dev/null || exit 0
# Markers of sessions idle for two weeks are removed, so the directory does not grow without bound.
find "$MARKER_DIR" -type f -mtime +14 -delete 2>/dev/null || true

FULL_PROMPT="$PROMPT"
PROMPT="${PROMPT:0:2000}"

SYSTEM_PROMPT="You rate coding-assistant tasks on two axes. \
Model tier, the cheapest model that will do the task well: \
haiku = trivial, mechanical, or lookup work (rename, typo, run a command, simple question). \
sonnet = typical software work (implement a feature, fix a bug with a known cause, write tests, refactor a module). \
opus = hard work (ambiguous root-cause debugging, architecture or design decisions, security review, large cross-cutting changes, subtle concurrency). \
Effort tier, the reasoning effort the task needs, from lowest to highest: \
low = trivial or mechanical work. \
medium = typical software work. \
high = hard work (ambiguous root cause, design decisions, security review). \
xhigh = very hard work with many unknowns or deep multi-step investigation. \
max = the hardest work, where a missed detail is costly. \
When unsure between two tiers on either axis, pick the higher one. \
Respond with exactly one line: <model tier>:<effort tier>:<reason in at most 15 words>. No other text."

# --bare is avoided because it skips keychain/OAuth login; hooks, tools and MCP are disabled instead
# The call is killed after CLASSIFIER_TIMEOUT seconds so the hook exits within its own limit. Polling replaces a
# timeout command because macOS does not ship one, and it starts no watchdog process that would need cleaning up.
CLASSIFIER_TIMEOUT=20
VERDICT_FILE=$(mktemp) || exit 0
MODEL_FIT_ADVISOR_CHILD=1 claude -p --model haiku \
  --settings '{"disableAllHooks":true}' --strict-mcp-config --tools "" \
  --system-prompt "$SYSTEM_PROMPT" \
  "Task: ${PROMPT}" \
  </dev/null >"$VERDICT_FILE" 2>/dev/null &
CLASSIFIER_PID=$!
DEADLINE=$((SECONDS + CLASSIFIER_TIMEOUT))
while kill -0 "$CLASSIFIER_PID" 2>/dev/null; do
  if ((SECONDS >= DEADLINE)); then
    kill "$CLASSIFIER_PID" 2>/dev/null || true
    rm -f "$VERDICT_FILE"
    exit 0
  fi
  sleep 0.2
done
wait "$CLASSIFIER_PID" 2>/dev/null || true
VERDICT=$(cat "$VERDICT_FILE" 2>/dev/null || true)
rm -f "$VERDICT_FILE"

# Whitespace and case are tolerated around both colons; the effort tier is optional so that a model-only verdict
# still parses and keeps the model-tier check working.
VERDICT_RE='^(haiku|sonnet|opus)[[:space:]]*:[[:space:]]*((low|medium|high|xhigh|max)[[:space:]]*:[[:space:]]*)?(.+)$'
# The first line that matches wins, so a preamble line or stray formatting from the classifier does not hide the verdict.
# Leading whitespace and backticks are stripped from each line before matching.
shopt -s nocasematch
VERDICT="${VERDICT//$'\r'/}"
MATCHED=""
while IFS= read -r line; do
  line="${line//\`/}"
  line="${line#"${line%%[![:space:]]*}"}"
  if [[ "$line" =~ $VERDICT_RE ]]; then
    MATCHED=1
    break
  fi
done <<<"$VERDICT"
shopt -u nocasematch
[[ -n "$MATCHED" ]] || exit 0
TIER=$(printf '%s' "${BASH_REMATCH[1]}" | tr '[:upper:]' '[:lower:]')
EFFORT=$(printf '%s' "${BASH_REMATCH[3]}" | tr '[:upper:]' '[:lower:]')
REASON="${BASH_REMATCH[4]:0:200}"

# PID of the nearest ancestor process whose command is `claude`, or nothing if none is found within 10 levels
claude_pid() {
  local pid=$PPID depth comm
  for ((depth = 0; depth < 10 && pid > 1; depth++)); do
    comm=$(ps -o comm= -p "$pid" 2>/dev/null || true)
    if [[ "${comm##*/}" == "claude" ]]; then
      printf '%s' "$pid"
      return
    fi
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ' || true)
    [[ "$pid" =~ ^[0-9]+$ ]] || return
  done
}

# Value of --model / --model=X in the claude process arguments
launch_model() {
  local args prev="" word
  local -a words=()
  args=$(ps -o args= -p "$1" 2>/dev/null || true)
  # Splitting into an array keeps the words from being glob-expanded against the current directory
  read -r -a words <<<"$args" || true
  for word in "${words[@]:-}"; do
    if [[ "$prev" == "--model" ]]; then
      printf '%s' "$word"
      return
    fi
    if [[ "$word" == --model=* ]]; then
      printf '%s' "${word#--model=}"
      return
    fi
    prev="$word"
  done
}

# Epoch seconds when the process started, from ps etime ([[dd-]hh:]mm:ss), which macOS and Linux both support
process_start_epoch() {
  local etime days=0 h=0 m=0 s=0
  local -a parts
  etime=$(ps -o etime= -p "$1" 2>/dev/null | tr -d ' ' || true)
  [[ -n "$etime" ]] || return
  if [[ "$etime" == *-* ]]; then
    days="${etime%%-*}"
    etime="${etime#*-}"
  fi
  IFS=: read -r -a parts <<<"$etime"
  case ${#parts[@]} in
    3) h=${parts[0]} m=${parts[1]} s=${parts[2]} ;;
    2) m=${parts[0]} s=${parts[1]} ;;
    *) return ;;
  esac
  printf '%s' "$(($(date +%s) - ((10#$days * 86400) + (10#$h * 3600) + (10#$m * 60) + 10#$s)))"
}

file_mtime() {
  stat -f %m "$1" 2>/dev/null || stat -c %Y "$1" 2>/dev/null || true
}

# Resolves the model the session is running as. /model saves its choice to settings, so a settings file written
# after claude started wins; otherwise the precedence is the --model launch flag, ANTHROPIC_MODEL, then local,
# project, and user settings.
current_model() {
  local cwd settings_file model pid start_epoch mtime settings_model=""
  cwd=$(printf '%s' "$STDIN_DATA" | jq -r '.cwd // ""' 2>/dev/null || true)
  pid=$(claude_pid)
  start_epoch=""
  [[ -n "$pid" ]] && start_epoch=$(process_start_epoch "$pid")

  for settings_file in "$cwd/.claude/settings.local.json" "$cwd/.claude/settings.json" "$HOME/.claude/settings.json"; do
    [[ -f "$settings_file" ]] || continue
    model=$(jq -r '.model // ""' "$settings_file" 2>/dev/null || true)
    [[ -n "$model" ]] || continue
    mtime=$(file_mtime "$settings_file")
    if [[ -n "$start_epoch" && -n "$mtime" && "$mtime" -gt "$start_epoch" ]]; then
      printf '%s' "$model"
      return
    fi
    [[ -z "$settings_model" ]] && settings_model="$model"
  done

  if [[ -n "$pid" ]]; then
    model=$(launch_model "$pid")
    if [[ -n "$model" ]]; then
      printf '%s' "$model"
      return
    fi
  fi
  if [[ -n "${ANTHROPIC_MODEL:-}" ]]; then
    printf '%s' "$ANTHROPIC_MODEL"
    return
  fi
  printf '%s' "$settings_model"
}

# Injects text as additionalContext for the main model
emit_context() {
  jq -n --arg ctx "$1" \
    '{hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext: $ctx}}'
}

# Effort text for the context and block paths; both stay empty when the verdict carried no effort tier
EFFORT_CONTEXT=""
EFFORT_NOTE=""
if [[ -n "$EFFORT" ]]; then
  EFFORT_CONTEXT="[model-fit-advisor] The same classifier rated this task as needing the '${EFFORT}' effort tier \
(low < medium < high < xhigh < max). Compare this with the effort level you are running at, if you can tell it. \
If it differs by a step or more, open your reply with one short line suggesting the user run '/effort ${EFFORT}' \
(upgrade or downgrade), noting that the change applies to their next message. \
If you cannot tell your effort level, or they match, say nothing about it."
  EFFORT_NOTE=" It also needs '${EFFORT}' effort; if your effort setting differs, run '/effort ${EFFORT}'."
fi

CURRENT_MODEL=$(current_model | tr '[:upper:]' '[:lower:]')
CURRENT_TIER=""
for candidate in haiku sonnet opus; do
  if [[ "$CURRENT_MODEL" == *"$candidate"* ]]; then
    CURRENT_TIER="$candidate"
    break
  fi
done

# Known tier: let a match through, with the effort context when there is one, and block a mismatch so the user can
# switch before the prompt runs. The blocked prompt is saved in the marker, so any next message (switched or not)
# goes through with the prompt replayed, and the effort rating is carried in the block reason because it is not
# injected again on the next message.
if [[ -n "$CURRENT_TIER" ]]; then
  if [[ "$CURRENT_TIER" == "$TIER" ]]; then
    [[ -n "$EFFORT_CONTEXT" ]] && emit_context "$EFFORT_CONTEXT"
    exit 0
  fi
  if ! printf '%s' "$FULL_PROMPT" >"$MARKER_FILE" 2>/dev/null; then
    exit 0
  fi
  BLOCK_REASON="[model-fit-advisor] This task was rated '${TIER}' (${REASON}), but the session is on '${CURRENT_TIER}'. \
Your prompt is saved: run '/model ${TIER}', then send 'go' to run it. Send 'go' without switching to keep \
'${CURRENT_TIER}'.${EFFORT_NOTE}"
  jq -n --arg reason "$BLOCK_REASON" '{decision: "block", reason: $reason}'
  exit 0
fi

# Unknown tier (unset, "default", or an unrecognised model): fall back to asking the main model to compare
MODEL_CONTEXT="[model-fit-advisor] A Haiku classifier rated this session's first task as needing the '${TIER}' tier (${REASON}). \
Compare this with the model you are running as. If they differ by a tier or more, open your reply with one short line \
suggesting the user run '/model ${TIER}' (upgrade or downgrade), noting that switching later re-reads the context uncached. \
If they match, say nothing about it. Then handle the task normally; do not wait for the user to switch."

if [[ -n "$EFFORT_CONTEXT" ]]; then
  emit_context "${MODEL_CONTEXT}"$'\n'"${EFFORT_CONTEXT}"
else
  emit_context "$MODEL_CONTEXT"
fi

exit 0
