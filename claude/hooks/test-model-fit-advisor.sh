#!/usr/bin/env bash
# test-model-fit-advisor.sh — Shell test harness for model-fit-advisor.sh
# Feeds UserPromptSubmit payloads to the hook with stub claude and ps on PATH, a throwaway HOME for its marker files,
# and fixture settings files. Asserts on the hook's stdout and on the marker files it writes.
# Usage: bash claude/hooks/test-model-fit-advisor.sh  (from repo root)
# Exits 1 if any test fails.

set -Euo pipefail

HOOK="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/model-fit-advisor.sh"

if [[ ! -f "$HOOK" ]]; then
  printf 'ERROR: Hook not found at %s\n' "$HOOK" >&2
  exit 1
fi
if ! command -v jq >/dev/null 2>&1; then
  printf 'ERROR: jq is required\n' >&2
  exit 1
fi

WORK_DIR=$(mktemp -d)
trap 'rm -rf -- "$WORK_DIR"' EXIT

STUB_DIR="$WORK_DIR/bin"
TEST_HOME="$WORK_DIR/home"
EMPTY_CWD="$WORK_DIR/empty"
mkdir -p "$STUB_DIR" "$TEST_HOME" "$EMPTY_CWD"

# Stub claude: prints the verdict in FAKE_VERDICT, standing in for the classifier call.
cat >"$STUB_DIR/claude" <<'STUB'
#!/bin/sh
printf '%s\n' "$FAKE_VERDICT"
STUB

# Stub ps: the hook's ancestor claude process started FAKE_ETIME ago and was launched with the arguments FAKE_ARGS.
cat >"$STUB_DIR/ps" <<'STUB'
#!/bin/sh
case "$*" in
  *comm=*) printf 'claude\n' ;;
  *etime=*) printf '%s\n' "$FAKE_ETIME" ;;
  *args=*) printf '%s\n' "$FAKE_ARGS" ;;
  *ppid=*) printf '1\n' ;;
esac
STUB
chmod +x "$STUB_DIR/claude" "$STUB_DIR/ps"

PASS=0
FAIL=0
OUT=""
SESSION=""
SESSION_COUNT=0

# Defaults for each test: the session model comes from ANTHROPIC_MODEL=haiku, the claude process started 10 minutes ago,
# and its arguments have no --model flag.
set_defaults() {
  ENV_MODEL=haiku
  ETIME=10:00
  ARGS=claude
  CWD=$EMPTY_CWD
}

new_session() {
  SESSION_COUNT=$((SESSION_COUNT + 1))
  SESSION="test-$$-$SESSION_COUNT"
}

# invoke PROMPT VERDICT: runs the hook for SESSION and leaves its stdout in OUT
invoke() {
  local payload
  payload=$(jq -cn --arg s "$SESSION" --arg p "$1" --arg c "$CWD" '{session_id: $s, prompt: $p, cwd: $c}')
  OUT=$(printf '%s' "$payload" | HOME="$TEST_HOME" PATH="$STUB_DIR:$PATH" \
    FAKE_VERDICT="$2" FAKE_ETIME="$ETIME" FAKE_ARGS="$ARGS" ANTHROPIC_MODEL="$ENV_MODEL" \
    bash "$HOOK" || true)
}

marker_path() {
  printf '%s/.claude/model-fit-advised/%s' "$TEST_HOME" "$SESSION"
}

pass() {
  PASS=$((PASS + 1))
}

fail() {
  FAIL=$((FAIL + 1))
  printf 'FAIL: %s\n  output: %s\n' "$1" "$OUT"
}

# assert_contains DESCRIPTION NEEDLE: stdout contains NEEDLE
assert_contains() {
  if [[ "$OUT" == *"$2"* ]]; then pass; else fail "$1 (expected to contain: $2)"; fi
}

# assert_not_contains DESCRIPTION NEEDLE: stdout does not contain NEEDLE
assert_not_contains() {
  if [[ "$OUT" == *"$2"* ]]; then fail "$1 (expected not to contain: $2)"; else pass; fi
}

# assert_silent DESCRIPTION: stdout is empty
assert_silent() {
  if [[ -z "$OUT" ]]; then pass; else fail "$1 (expected no output)"; fi
}

# assert_marker_absent DESCRIPTION: no marker file exists for SESSION
assert_marker_absent() {
  if [[ ! -e "$(marker_path)" ]]; then pass; else fail "$1 (marker was written)"; fi
}

# assert_marker_present DESCRIPTION: a marker file exists for SESSION
assert_marker_present() {
  if [[ -e "$(marker_path)" ]]; then pass; else fail "$1 (marker was not written)"; fi
}

# set_mtime FILE SECONDS_AGO: sets the modification time, portable across GNU and BSD touch and date
set_mtime() {
  local when=$(($(date +%s) - $2))
  if date --version >/dev/null 2>&1; then
    touch -d "@$when" "$1"
  else
    touch -t "$(date -r "$when" +%Y%m%d%H%M.%S)" "$1"
  fi
}

# make_settings DIR MODEL SECONDS_AGO: writes DIR/.claude/settings.json with a model and a chosen mtime
make_settings() {
  mkdir -p "$1/.claude"
  printf '{"model": "%s"}\n' "$2" >"$1/.claude/settings.json"
  set_mtime "$1/.claude/settings.json" "$3"
}

# check_current EXPECTED_TIER DESCRIPTION: the hook's view of the session model is EXPECTED_TIER. A verdict on the
# other side of a mismatch makes the block reason state which tier the session is on.
check_current() {
  local verdict=haiku
  if [[ "$1" == haiku ]]; then verdict=sonnet; fi
  new_session
  invoke "Resolve the session model for this case" "$verdict:medium:Test verdict."
  assert_contains "$2" "session is on '$1'"
}

test_verdict_parsing() {
  set_defaults
  new_session
  invoke "Implement the export endpoint for reports" $'Sure, here is the rating:\nsonnet:medium:Typical feature work.'
  assert_contains "verdict after a preamble line is used" "rated 'sonnet'"

  new_session
  invoke "Implement the export endpoint for reports" "   sonnet:medium:Typical feature work."
  assert_contains "verdict with leading spaces is used" "rated 'sonnet'"

  new_session
  invoke "Implement the export endpoint for reports" "\`sonnet:medium:Typical feature work.\`"
  assert_contains "verdict wrapped in backticks is used" "rated 'sonnet'"

  new_session
  invoke "Implement the export endpoint for reports" "Sonnet :  Medium : Mixed case and spacing."
  assert_contains "mixed case and extra whitespace are tolerated" "rated 'sonnet'"
  assert_contains "effort tier is read with mixed case" "It also needs 'medium' effort"
  assert_contains "reason keeps its text" "(Mixed case and spacing.)"

  new_session
  invoke "Implement the export endpoint for reports" "sonnet: Model only reason."
  assert_contains "model-only verdict still drives the check" "rated 'sonnet'"
  assert_not_contains "model-only verdict omits the effort note" "It also needs"

  new_session
  invoke "Implement the export endpoint for reports" "I cannot rate this request."
  assert_silent "output with no verdict line fails open"

  new_session
  invoke "Rename the variable foo to bar" "haiku:low:Simple rename."
  assert_silent "matching tier produces no context"
}

test_model_resolution() {
  set_defaults
  make_settings "$WORK_DIR/newer" opus 60
  CWD="$WORK_DIR/newer"
  ARGS="claude --model sonnet"
  check_current opus "settings file modified after start beats the launch flag and ANTHROPIC_MODEL"

  set_defaults
  make_settings "$WORK_DIR/older-flag" opus 3600
  CWD="$WORK_DIR/older-flag"
  ARGS="claude --model sonnet"
  check_current sonnet "launch flag beats ANTHROPIC_MODEL when settings are older than the process"

  set_defaults
  make_settings "$WORK_DIR/older-env" opus 3600
  CWD="$WORK_DIR/older-env"
  check_current haiku "ANTHROPIC_MODEL beats an older settings file"

  set_defaults
  ENV_MODEL=""
  make_settings "$WORK_DIR/older-only" opus 3600
  CWD="$WORK_DIR/older-only"
  check_current opus "older settings file is used when nothing else is set"
}

test_process_start_parsing() {
  set_defaults
  ETIME=00:30
  make_settings "$WORK_DIR/short-elapsed" opus 10
  CWD="$WORK_DIR/short-elapsed"
  check_current opus "mm:ss elapsed time places the start before the settings edit"

  set_defaults
  ETIME=02:00:00
  make_settings "$WORK_DIR/hours-elapsed" opus 3600
  CWD="$WORK_DIR/hours-elapsed"
  check_current opus "hh:mm:ss elapsed time places the start before the settings edit"

  set_defaults
  ETIME=1-00:00:00
  make_settings "$WORK_DIR/days-elapsed" opus 3600
  CWD="$WORK_DIR/days-elapsed"
  check_current opus "dd-hh:mm:ss elapsed time places the start a day back"

  set_defaults
  ETIME=1-00:00:00
  make_settings "$WORK_DIR/days-elapsed-old" opus 100000
  CWD="$WORK_DIR/days-elapsed-old"
  check_current haiku "dd-hh:mm:ss start rejects a settings edit from before the process started"
}

test_marker_lifecycle() {
  set_defaults
  new_session
  local -r session_prompt="Rename the billing ledger helper across the modules"

  invoke "$session_prompt" "sonnet:medium:Typical feature work."
  assert_contains "mismatched first task is blocked" "rated 'sonnet'"
  if grep -qF "Rename the billing ledger" "$(marker_path)"; then
    pass
  else
    fail "blocked prompt is saved in the marker"
  fi

  invoke "go" "haiku:low:Unused verdict."
  assert_contains "next prompt replays the held-back prompt" "HELD_BACK_PROMPT"
  assert_contains "replay quotes the saved prompt" "Rename the billing ledger helper across the modules"
  if [[ ! -s "$(marker_path)" ]]; then pass; else fail "marker is emptied after the replay"; fi

  invoke "Something else entirely for later" "sonnet:medium:Unused verdict."
  assert_silent "later prompts pass through without replay or block"
}

test_skip_rules() {
  set_defaults
  new_session
  invoke "/model sonnet" "sonnet:medium:Unused verdict."
  assert_silent "slash command as first prompt is not classified"
  assert_marker_absent "slash command as first prompt writes no marker"

  invoke "go" "sonnet:medium:Unused verdict."
  assert_silent "short continuation as first prompt is not classified"
  assert_marker_absent "short continuation as first prompt writes no marker"

  invoke "Refactor the billing module into two services" "haiku:low:Simple refactor."
  assert_marker_present "later task-like prompt is still classified"
}

test_session_id_guard() {
  set_defaults
  SESSION="../escape-$$"
  invoke "Rename the variable foo to bar" "sonnet:medium:Unused verdict."
  assert_silent "session id with path characters is rejected"
  if [[ ! -e "$TEST_HOME/.claude/escape-$$" && ! -e "$TEST_HOME/escape-$$" ]]; then
    pass
  else
    fail "rejected session id writes nothing outside the marker directory"
  fi
}

test_verdict_parsing
test_model_resolution
test_process_start_parsing
test_marker_lifecycle
test_skip_rules
test_session_id_guard

printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
