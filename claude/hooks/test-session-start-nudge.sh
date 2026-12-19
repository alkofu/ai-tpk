#!/usr/bin/env bash
# test-session-start-nudge.sh -- Shell test harness for the pending-items nudge in session-start.sh.
# Runs the hook with HOME pointed at a temp directory, so the real ~/.ai-tpk is never read.
# Usage: bash claude/hooks/test-session-start-nudge.sh  (from repo root)
# Exits 1 if any test fails.

set -Euo pipefail

HOOK="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/session-start.sh"

if [[ ! -f "$HOOK" ]]; then
  printf 'ERROR: Hook not found at %s\n' "$HOOK" >&2
  exit 1
fi

FAKE_HOME=$(mktemp -d)
trap 'rm -rf -- "$FAKE_HOME"' EXIT

PASS=0
FAIL=0

# Prints the systemMessage the hook emits, or nothing when it emits none.
# Arguments: $1 - optional SessionStart payload (default '{}')
run_hook() {
  local payload='{}'
  if [[ $# -gt 0 ]]; then
    payload=$1
  fi
  printf '%s' "$payload" | HOME="$FAKE_HOME" bash "$HOOK" 2>/dev/null | jq -r '.systemMessage // empty' || true
}

# Prints the hook's raw stdout.
run_hook_raw() {
  printf '{}' | HOME="$FAKE_HOME" bash "$HOOK" 2>/dev/null || true
}

assert_eq() {
  local name=$1 expected=$2 actual=$3
  if [[ "$actual" == "$expected" ]]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    printf 'FAIL: %s\n  expected: %s\n  actual:   %s\n' "$name" "$expected" "$actual" >&2
  fi
}

# Writes an observation with a filename that matches the review-observations pattern.
write_observation() {
  local n=$1 skill=$2
  mkdir -p "$FAKE_HOME/.ai-tpk/observations"
  printf -- '---\ntimestamp: 2026-12-18T00:00:00Z\ntrigger: test\naffected_skill: %s\nwhat_happened: test\nproposed_fix: test\n---\n' "$skill" \
    >"$FAKE_HOME/.ai-tpk/observations/2026-12-18-000000-$n-obs-$n.md"
}

reset_home() {
  rm -rf -- "$FAKE_HOME/.ai-tpk"
}

MSG_SUFFIX=' Run /review-observations to review them.'

# Test 1: no observations and no lessons -> no output.
reset_home
assert_eq "no pending items emits nothing" "" "$(run_hook)"

# Test 2: two observations for one skill -> counts only, no issue threshold.
write_observation 1 alpha
write_observation 2 alpha
assert_eq "two observations print counts without threshold" \
  "[ai-tpk] 2 pending observation(s), 0 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 3: a third observation for the same skill reaches the threshold.
write_observation 3 alpha
assert_eq "three observations for one skill flag the issue threshold" \
  "[ai-tpk] 3 pending observation(s), 0 open lesson(s). 1 skill(s) reached the 3-occurrence threshold for a GitHub issue.${MSG_SUFFIX}" \
  "$(run_hook)"

# Test 4: three observations under the general group ("none") do not flag the threshold.
reset_home
write_observation 1 none
write_observation 2 none
write_observation 3 none
assert_eq "general (none) observations never flag the threshold" \
  "[ai-tpk] 3 pending observation(s), 0 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 5: files whose names do not match the pattern, and files in archive/, are not counted.
reset_home
write_observation 1 alpha
printf -- '---\naffected_skill: alpha\n---\n' >"$FAKE_HOME/.ai-tpk/observations/issue-body.md"
mkdir -p "$FAKE_HOME/.ai-tpk/observations/archive"
printf -- '---\naffected_skill: alpha\n---\n' >"$FAKE_HOME/.ai-tpk/observations/archive/2026-12-18-000000-9-old.md"
assert_eq "non-matching filenames and archive/ are not counted" \
  "[ai-tpk] 1 pending observation(s), 0 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 6: lessons count only when open, and a lesson present in both files counts once.
reset_home
mkdir -p "$FAKE_HOME/.ai-tpk/lessons"
printf '%s\n' \
  '{"lesson_id":"EVW-1","status":"open"}' \
  '{"lesson_id":"EVW-2","status":"applied"}' \
  '{"lesson_id":"EVW-3","status":"rejected"}' >"$FAKE_HOME/.ai-tpk/lessons/recurring.jsonl"
printf '%s\n' \
  '{"lesson_id":"EVW-1","status":"open"}' \
  '{"lesson_id":"EVW-4","status":"open"}' >"$FAKE_HOME/.ai-tpk/lessons/candidates.jsonl"
assert_eq "closed lessons are skipped and duplicates count once" \
  "[ai-tpk] 0 pending observation(s), 2 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 7: only closed lessons leaves nothing to say.
reset_home
mkdir -p "$FAKE_HOME/.ai-tpk/lessons"
printf '%s\n' '{"lesson_id":"EVW-2","status":"applied"}' >"$FAKE_HOME/.ai-tpk/lessons/recurring.jsonl"
assert_eq "only applied lessons emit nothing" "" "$(run_hook)"

# Test 8: a malformed line is skipped instead of hiding every lesson.
reset_home
mkdir -p "$FAKE_HOME/.ai-tpk/lessons"
printf '%s\n' \
  '{"lesson_id":"EVW-1","status":"open"}' \
  'garbage' \
  '42' \
  '{"lesson_id":"EVW-2","status":"open"}' >"$FAKE_HOME/.ai-tpk/lessons/candidates.jsonl"
assert_eq "malformed lines are skipped" \
  "[ai-tpk] 0 pending observation(s), 2 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 9: a lesson closed in one file and open in the other is not open.
reset_home
mkdir -p "$FAKE_HOME/.ai-tpk/lessons"
printf '%s\n' '{"lesson_id":"EVW-1","status":"confirmed"}' >"$FAKE_HOME/.ai-tpk/lessons/recurring.jsonl"
printf '%s\n' \
  '{"lesson_id":"EVW-1","status":"open"}' \
  '{"lesson_id":"EVW-2","status":"open"}' >"$FAKE_HOME/.ai-tpk/lessons/candidates.jsonl"
assert_eq "a lesson closed in any file is not counted" \
  "[ai-tpk] 0 pending observation(s), 1 open lesson(s).${MSG_SUFFIX}" "$(run_hook)"

# Test 10: the nudge is one line of JSON.
assert_eq "output is a single JSON line" "1" "$(run_hook_raw | wc -l | tr -d ' ')"

# Test 11: no nudge after a compaction; other sources still get it.
assert_eq "compact source emits nothing" "" "$(run_hook '{"source":"compact"}')"
assert_eq "resume source still emits the nudge" \
  "[ai-tpk] 0 pending observation(s), 1 open lesson(s).${MSG_SUFFIX}" "$(run_hook '{"source":"resume"}')"

printf 'session-start nudge tests: %d passed, %d failed\n' "$PASS" "$FAIL"
if [[ "$FAIL" -ne 0 ]]; then
  exit 1
fi
