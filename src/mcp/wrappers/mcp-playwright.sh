#!/usr/bin/env bash
set -euo pipefail

# Launches the Playwright MCP server so Claude can drive a browser to open,
# test, and screenshot local and dev web apps.
#
# - --isolated keeps the browser profile in memory. Cookies, local storage,
#   and any login done in the window are discarded when the browser closes.
# - Headless by default. Start Claude with TPK_BROWSER_HEADED=1 in its
#   environment to get a visible window, for example to log in by hand.
# - The browser may only request the origins listed in ALLOWED_ORIGINS_FILE,
#   which is created with localhost defaults when missing. Playwright
#   documents this filter as a convenience, not a security boundary: it does
#   not apply to redirects, WebSocket, or DNS prefetch.
# - --block-service-workers, because Playwright's request interception (which
#   the origin filter relies on) does not see requests made by service workers.
#   For the same reason a page init script removes SharedWorker, whose requests
#   also bypass the filter, and RTCPeerConnection, which can reach any host
#   over UDP.
# - --no-webmcp, so tools a page registers through the WebMCP API are never
#   exposed to Claude.
# - No --caps flag, so the cookie and storage tools are not exposed.
# - Downloads are refused (acceptDownloads: false in the session config), so a
#   page cannot fill the disk between tool calls.
# - Extra command-line arguments are refused, and variables the server, Node,
#   or npm read as options are removed (PLAYWRIGHT_*, PW_*, PWDEBUG*,
#   PWTEST_*, PWMCP_*, SELENIUM_*, DEBUG, DEBUG_FILE, SSLKEYLOGFILE,
#   NODE_OPTIONS, NODE_PATH, PREFIX, DESTDIR, DYLD_*, and npm_config_* and
#   npm_package_* in any case), because they could override the flags above
#   (run the browser on a remote grid, switch on Playwright's test mode or
#   inspector, preload code, log browser traffic or TLS keys to a file).
#   Playwright also reads its own variables from npm_package_config_*.
# - npx runs with --prefix set to the session directory, so npm neither walks
#   up the directory tree for a project (and its node_modules or .npmrc) nor
#   reads a global npmrc from elsewhere.
# - Each server gets a private session directory with four parts:
#     owners      - PIDs of the wrapper and the server, written only here
#     config.json - the server's config file (outside the tools' reach)
#     page-init.js - the init script config.json loads into every page
#     workspace/  - the server's cwd and output directory. With --ignore-roots
#                   it is the only place tools can read or write: snapshots,
#                   screenshots, uploads, files named in a tool call.
#     tmp/        - the server's TMPDIR, so Playwright's and Chrome's own temp
#                   files are kept out of the workspace and cleaned up too.
# - The session directory is deleted when the server exits, and a directory
#   whose processes are all gone (after a crash or SIGKILL) is deleted on the
#   next start.
#
# The browser is the system Google Chrome (Playwright MCP's default channel).

readonly ALLOWED_ORIGINS_FILE="$HOME/.config/tpk/browser-allowed-origins"
readonly SESSION_PREFIX="tpk-playwright-mcp."
# Cap on the workspace size. After each tool response the server deletes its
# oldest output files beyond it.
readonly OUTPUT_MAX_SIZE=$((1024 * 1024 * 1024))
# A full origin with an optional port. Hostnames and IPv4 addresses may use a
# `*` wildcard port; bracketed IPv6 addresses may not, because Playwright's
# wildcard-port matching does not handle them.
readonly ORIGIN_RE='^https?://(\[[0-9A-Fa-f:]+\](:[0-9]+)?|[A-Za-z0-9.-]+(:([0-9]+|\*))?)$'

if [[ $# -gt 0 ]]; then
  echo "Error: mcp-playwright.sh takes no arguments; they would override its hardening flags" >&2
  exit 1
fi

# Session directories go in TMPDIR only when it is private to the user (owned
# by them and not group- or world-writable, like the per-user TMPDIR macOS
# sets). Otherwise, for example when TMPDIR is unset or is a shared /tmp, they
# go under the user's home.
tmpdir_is_private() {
  [[ -n "${TMPDIR:-}" && -d "$TMPDIR" && -O "$TMPDIR" ]] || return 1
  # -H checks the directory a symlinked TMPDIR points to, not the link.
  [[ -z "$(find -H "$TMPDIR" -maxdepth 0 \( -perm -020 -o -perm -002 \) 2>/dev/null)" ]]
}
if tmpdir_is_private; then
  session_root="${TMPDIR%/}"
else
  session_root="$HOME/.cache/tpk-playwright-mcp"
  mkdir -p "$session_root"
  chmod 700 "$session_root"
fi
readonly session_root

# Matched case-insensitively because npm reads npm_config_* in any case. PW*
# alone would also remove PWD.
shopt -s nocasematch
while IFS= read -r var; do
  case "$var" in
    PLAYWRIGHT_* | PW_* | PWDEBUG* | PWTEST_* | PWMCP_* | SELENIUM_* | DEBUG | DEBUG_FILE | SSLKEYLOGFILE | NODE_OPTIONS | NODE_PATH | PREFIX | DESTDIR | DYLD_* | npm_config_* | npm_package_*)
      unset "$var"
      ;;
  esac
done < <(compgen -e)
shopt -u nocasematch

if [[ ! -f "$ALLOWED_ORIGINS_FILE" ]]; then
  mkdir -p "$(dirname -- "$ALLOWED_ORIGINS_FILE")"
  printf '%s\n' \
    '# Origins the Playwright MCP browser may request, one per line.' \
    '# Format: scheme://host[:port]. A port of * matches any explicit port but' \
    '# not the default one (80/443), so list the port-less form as well.' \
    '# Warning: a * port also matches http://host:x@other-host/, which lets a' \
    '# page navigate to any host. Prefer explicit ports.' \
    '# IPv6 hosts need brackets and cannot use a * port, e.g. http://[::1]:3000.' \
    '# The defaults reach every local service; list specific dev ports instead' \
    '# (e.g. http://localhost:3000) to keep the browser away from the rest.' \
    '# Requests to every other origin are blocked. Lines starting with # are' \
    '# ignored.' \
    'http://localhost' \
    'http://localhost:*' \
    'http://127.0.0.1' \
    'http://127.0.0.1:*' \
    'https://localhost' \
    'https://localhost:*' \
    'https://127.0.0.1' \
    'https://127.0.0.1:*' >"$ALLOWED_ORIGINS_FILE"
  echo "Playwright MCP: created $ALLOWED_ORIGINS_FILE with localhost defaults" >&2
fi

origins=""
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%%#*}"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [[ -z "$line" ]] && continue
  if [[ ! "$line" =~ $ORIGIN_RE ]]; then
    echo "Error: invalid origin '$line' in $ALLOWED_ORIGINS_FILE (expected scheme://host[:port]; IPv6 cannot use a * port)" >&2
    exit 1
  fi
  origins="${origins:+$origins;}$line"
done <"$ALLOWED_ORIGINS_FILE"

# An empty allow-list would make Playwright allow every origin.
if [[ -z "$origins" ]]; then
  echo "Error: $ALLOWED_ORIGINS_FILE lists no origins -- refusing to start with an unrestricted browser" >&2
  exit 1
fi

# Deletes session directories whose recorded processes are all gone. A
# directory whose owners file is missing or holds no PID is only removed once
# it is an hour old, so a wrapper that has just created its directory is never
# swept.
sweep_stale_sessions() {
  local dir pid alive
  local -a owners
  for dir in "$session_root"/"$SESSION_PREFIX"*; do
    [[ -d "$dir" ]] || continue
    owners=()
    if [[ -f "$dir/owners" ]]; then
      read -r -a owners <"$dir/owners" || true
    fi
    alive=false
    for pid in "${owners[@]+"${owners[@]}"}"; do
      if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
        alive=true
      fi
    done
    if [[ "$alive" == true ]]; then
      continue
    fi
    if [[ ${#owners[@]} -eq 0 && -z "$(find "$dir" -maxdepth 0 -mmin +60)" ]]; then
      continue
    fi
    rm -rf -- "$dir" || true
  done
}

# Replaces the owners file in one rename, so a concurrent sweep never reads it
# half-written.
write_owners() {
  printf '%s\n' "$*" >"$session_dir/owners.tmp"
  mv -f -- "$session_dir/owners.tmp" "$session_dir/owners"
}

session_dir=""
child_pid=""

# shellcheck disable=SC2329 # invoked by the EXIT trap
cleanup() {
  if [[ -n "$child_pid" ]]; then
    kill "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  if [[ -n "$session_dir" ]]; then
    rm -rf -- "$session_dir"
  fi
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

sweep_stale_sessions
session_dir="$(mktemp -d "$session_root/${SESSION_PREFIX}XXXXXX")"
write_owners "$$"
workspace="$session_dir/workspace"
mkdir "$workspace" "$session_dir/tmp"
config_file="$session_dir/config.json"
# initScript paths are resolved relative to the config file's directory.
printf '%s\n' \
  'delete globalThis.SharedWorker;' \
  'delete globalThis.RTCPeerConnection;' \
  'delete globalThis.webkitRTCPeerConnection;' >"$session_dir/page-init.js"
printf '%s\n' '{"browser":{"contextOptions":{"acceptDownloads":false},"initScript":["page-init.js"]}}' >"$config_file"

args=(
  --config "$config_file"
  --isolated
  --block-service-workers
  --no-webmcp
  --allowed-origins "$origins"
  --ignore-roots
  --output-dir "$workspace"
  --output-max-size "$OUTPUT_MAX_SIZE"
  --file-paths absolute
)
if [[ "${TPK_BROWSER_HEADED:-}" == "1" ]]; then
  mode="headed"
else
  args+=(--headless)
  mode="headless"
fi

echo "Playwright MCP: $mode, isolated profile, workspace $workspace, allowed origins: $origins" >&2

# The server runs as a child rather than through exec so the EXIT trap can
# delete the session directory. A background job's stdin defaults to
# /dev/null, so the MCP stdio stream is handed over explicitly on fd 3.
exec 3<&0
(
  cd -- "$workspace"
  export TMPDIR="$session_dir/tmp"
  exec npx --prefix "$session_dir" --yes @playwright/mcp@0.0.87 "${args[@]}" <&3 3<&-
) &
child_pid=$!
exec 3<&-
write_owners "$$" "$child_pid"

status=0
wait "$child_pid" || status=$?
child_pid=""
exit "$status"
