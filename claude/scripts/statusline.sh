#!/usr/bin/env bash
# Claude Code status line: model, directory, git branch (and worktree marker),
# context window usage, and session cost.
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

# Prints "<pr-number> <issue-numbers>" for the PR of the current branch, where
# issue numbers are the comma-separated issues the PR closes. Prints a single
# space when there is no PR or `gh` is unavailable.
#
# `gh` is a network call and the status line re-renders often, so the answer is
# cached per branch and a stale cache is refreshed in a detached background
# process. The render itself never waits on the network: it shows the cached
# value (empty until the first refresh finishes).
lookup_pr_info() {
  local -r work_dir="$1"
  local -r cache_key="$2"

  if ! command -v gh >/dev/null 2>&1; then
    printf ' \n'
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
    (
      result="$(cd "$work_dir" && gh pr view --json number,closingIssuesReferences \
        --jq '[.number, ([.closingIssuesReferences[].number] | map(tostring) | join(","))] | join(" ")' \
        2>/dev/null || true)"
      tmp_file="$(mktemp "$cache_dir/.tmp.XXXXXX")"
      printf '%s\n' "$result" >"$tmp_file"
      mv "$tmp_file" "$cache_file"
    ) >/dev/null 2>&1 </dev/null &
    disown
  fi

  local cached=""
  IFS= read -r cached <"$cache_file" || true
  printf '%s\n' "${cached:- }"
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
      pr_number="${pr_info%% *}"
      pr_issues="${pr_info#* }"
      if [[ -n "$pr_number" ]]; then
        segments+=("PR #${pr_number}")
      fi
      if [[ -n "$pr_issues" ]]; then
        segments+=("issue #${pr_issues//,/, #}")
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
