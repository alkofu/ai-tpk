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

run_hook() {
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

write_observation() {
  local slug=$1 skill=$2
  mkdir -p "$FAKE_HOME/.ai-tpk/observations"
  printf -- '---\ntimestamp: 2026-12-18T00:00:00Z\ntrigger: test\naffected_skill: %s\nwhat_happened: test\nproposed_fix: test\n---\n' "$skill" \
    >"$FAKE_HOME/.ai-tpk/observations/$slug.md"
}

# Test 1: no observations and no lessons -> no output.
OUT=$(run_hook)
assert_eq "no pending items prints nothing" "" "$OUT"

# Test 2: two observations for one skill -> counts only, no issue threshold.
write_observation obs-a alpha
write_observation obs-b alpha
OUT=$(run_hook)
assert_eq "two observations print counts without threshold" \
  "[ai-tpk] 2 pending observation(s), 0 open lesson(s). Run /review-observations to review them." "$OUT"

# Test 3: a third observation for the same skill reaches the threshold.
write_observation obs-c alpha
OUT=$(run_hook)
assert_eq "three observations for one skill flag the issue threshold" \
  "[ai-tpk] 3 pending observation(s), 0 open lesson(s). 1 skill(s) reached the 3-occurrence threshold for a GitHub issue. Run /review-observations to review them." "$OUT"

# Test 4: lessons count toward the nudge.
rm -rf -- "$FAKE_HOME/.ai-tpk/observations"
mkdir -p "$FAKE_HOME/.ai-tpk/lessons"
printf '{"lesson_id":"a"}\n{"lesson_id":"b"}\n' >"$FAKE_HOME/.ai-tpk/lessons/recurring.jsonl"
printf '{"lesson_id":"c"}\n' >"$FAKE_HOME/.ai-tpk/lessons/candidates.jsonl"
OUT=$(run_hook)
assert_eq "lessons alone print the lesson count" \
  "[ai-tpk] 0 pending observation(s), 3 open lesson(s). Run /review-observations to review them." "$OUT"

printf 'session-start nudge tests: %d passed, %d failed\n' "$PASS" "$FAIL"
if [[ "$FAIL" -ne 0 ]]; then
  exit 1
fi
