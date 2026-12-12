#!/usr/bin/env bash
# Claude Code status line: model, directory, git branch (and worktree marker),
# PR or `gh stack` chain, closing issues, context window usage, and session cost.
#
# Claude Code pipes a JSON document describing the session to stdin and renders
# whatever this script prints to stdout. The script never fails loudly: a
# missing field or tool simply drops that segment from the line.
set -Eeuo pipefail

if ! command -v jq >/dev/null 2>&1; then
  printf 'claude\n'
  exit 0
fi

input="$(cat)"

# Cached lookups older than this many minutes are refreshed in the background.
readonly PR_CACHE_TTL_MINUTES=1

# Builds the cached record for a branch that is part of a `gh stack` stack.
# Reads `gh stack view --json` on stdin and the repository's PRs via --argjson
# prs. Every stack branch becomes a chain entry (bottom to top) carrying its PR
# number, whether it is merged, and whether it is checked out; `pr` and
# `issues` describe the checked-out branch.
# shellcheck disable=SC2016 # `$name` here is jq syntax, not a shell expansion.
readonly STACK_RECORD_FILTER='
  [.branches[] | . as $b
    | ($prs | map(select(.headRefName == $b.name)) | .[0]) as $pr
    | {
        pr: ($pr.number // null),
        merged: (($b.isMerged // false) or (($pr.state // "") == "MERGED")),
        current: ($b.isCurrent // false),
        issues: [($pr.closingIssuesReferences // [])[].number]
      }
  ] as $chain
  | ($chain | map(select(.current)) | .[0]) as $current
  | {
      stack: ($chain | map({pr, merged, current})),
      pr: ($current.pr // null),
      issues: ($current.issues // [])
    }
'

# Turns a cached record into display segments, one per line: either the stack
# chain (merged PRs ticked, the checked-out PR bracketed, `?` for a branch with
# no PR yet) or a plain PR number, then the checked-out PR's closing issues.
# shellcheck disable=SC2016 # `$name` here is jq syntax, not a shell expansion.
readonly RECORD_SEGMENTS_FILTER='
  (
    if (.stack // null) != null then
      "stack " + (
        .stack
        | map(
            ((if .merged then "✓" else "" end)
              + (if .pr != null then "#\(.pr)" else "?" end)) as $label
            | if .current then "[\($label)]" else $label end
          )
        | join(" → ")
      )
    elif (.pr // null) != null then
      "PR #\(.pr)"
    else
      empty
    end
  ),
  (
    if ((.issues // []) | length) > 0 then
      "issue " + (.issues | map("#\(.)") | join(", "))
    else
      empty
    end
  )
'

# Looks up the PR data for the branch checked out in `work_dir` and writes it to
# `cache_file` as one JSON record (see STACK_RECORD_FILTER), or an empty file
# when the branch has no PR. When the checked-out branch is part of a `gh stack`
# stack of two or more branches, the whole stack is resolved with a single
# `gh pr list` request regardless of its size. A failed stack lookup leaves the
# previous cache content in place.
refresh_pr_info() {
  local -r work_dir="$1"
  local -r cache_dir="$2"
  local -r cache_file="$3"

  local stack_json result tmp_file prs_json
  stack_json="$(cd "$work_dir" && gh stack view --json 2>/dev/null || true)"

  if jq -e '(.branches | length) >= 2 and any(.branches[]; .isCurrent == true)' >/dev/null 2>&1 <<<"$stack_json"; then
    prs_json="$(cd "$work_dir" && gh pr list --state all --limit 100 \
      --json number,headRefName,state,closingIssuesReferences 2>/dev/null)" || return 0
    result="$(jq -c --argjson prs "$prs_json" "$STACK_RECORD_FILTER" <<<"$stack_json")" || return 0
  else
    result="$(cd "$work_dir" && gh pr view --json number,closingIssuesReferences 2>/dev/null \
      | jq -c '{pr: .number, issues: [.closingIssuesReferences[].number]}' 2>/dev/null || true)"
  fi

  tmp_file="$(mktemp "$cache_dir/.tmp.XXXXXX")"
  printf '%s\n' "$result" >"$tmp_file"
  mv "$tmp_file" "$cache_file"
}

# Prints the cached PR record for a branch (empty when there is none).
#
# `gh` is a network call and the status line re-renders often, so the record is
# cached per branch and a stale cache is refreshed in a detached background
# process. The render itself never waits on the network: it shows the cached
# value (empty until the first refresh finishes).
lookup_pr_info() {
  local -r work_dir="$1"
  local -r cache_key="$2"

  if ! command -v gh >/dev/null 2>&1; then
    return 0
  fi

  local cache_dir cache_file key
  cache_dir="${TMPDIR:-/tmp}/claude-statusline-$(id -u)"
  mkdir -p "$cache_dir"
  chmod 700 "$cache_dir"
  key="$(printf '%s' "$cache_key" | cksum | cut -d' ' -f1)"
  cache_file="$cache_dir/pr-$key"

  local needs_refresh=false
  if [[ ! -f "$cache_file" ]]; then
    : >"$cache_file"
    needs_refresh=true
  elif [[ -z "$(find "$cache_file" -mmin "-${PR_CACHE_TTL_MINUTES}" 2>/dev/null)" ]]; then
    # Bump the mtime now so concurrent renders do not each start a refresh.
    touch "$cache_file"
    needs_refresh=true
  fi

  if [[ "$needs_refresh" == "true" ]]; then
    (refresh_pr_info "$work_dir" "$cache_dir" "$cache_file") >/dev/null 2>&1 </dev/null &
    disown
  fi

  local cached=""
  IFS= read -r cached <"$cache_file" || true
  printf '%s\n' "$cached"
}

model="$(jq -r '.model.display_name // empty' <<<"$input")"
dir="$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$input")"
cost="$(jq -r '.cost.total_cost_usd // empty' <<<"$input")"
context_pct="$(jq -r '
    .context_window.used_percentage
    // (
        (.context_window.current_usage // empty) as $u
        | (.context_window.context_window_size // empty) as $size
        | if $size > 0 then
            ((($u.input_tokens // 0)
              + ($u.cache_creation_input_tokens // 0)
              + ($u.cache_read_input_tokens // 0)) * 100 / $size)
          else empty end
    )
    // empty
' <<<"$input")"

segments=()

if [[ -n "$model" ]]; then
  segments+=("$model")
fi

if [[ -n "$dir" ]]; then
  segments+=("${dir##*/}")

  branch="$(git -C "$dir" symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  on_branch=false
  if [[ -n "$branch" ]]; then
    on_branch=true
  else
    branch="$(git -C "$dir" rev-parse --short HEAD 2>/dev/null || true)"
  fi
  if [[ -n "$branch" ]]; then
    git_dir="$(git -C "$dir" rev-parse --absolute-git-dir 2>/dev/null || true)"
    common_dir="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
    if [[ -n "$git_dir" && -n "$common_dir" && "$git_dir" != "$common_dir" ]]; then
      segments+=("$branch (worktree)")
    else
      segments+=("$branch")
    fi

    if [[ "$on_branch" == "true" ]]; then
      pr_info="$(lookup_pr_info "$dir" "${common_dir}:${branch}")"
      if [[ -n "$pr_info" ]]; then
        while IFS= read -r pr_segment; do
          if [[ -n "$pr_segment" ]]; then
            segments+=("$pr_segment")
          fi
        done < <(jq -r "$RECORD_SEGMENTS_FILTER" <<<"$pr_info" 2>/dev/null || true)
      fi
    fi
  fi
fi

if [[ -n "$context_pct" ]]; then
  segments+=("ctx $(printf '%.0f' "$context_pct")%")
fi

if [[ -n "$cost" ]]; then
  segments+=("$(printf '$%.2f' "$cost")")
fi

if [[ ${#segments[@]} -eq 0 ]]; then
  printf 'claude\n'
  exit 0
fi

out=""
for segment in "${segments[@]}"; do
  out+="${out:+ · }${segment}"
done
printf '%s\n' "$out"
