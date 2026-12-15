#!/usr/bin/env bash

set -euo pipefail

RED='\033[0;31m'
NC='\033[0m'

if ! command -v node >/dev/null 2>&1; then
  # shellcheck disable=SC2059  # ANSI colour escape mixed with format specifiers
  printf "${RED}Error: node is not installed or not in PATH. Please install Node.js >= 18.18.0.${NC}\n" >&2
  exit 1
fi

NODE_VERSION=$(node -e 'process.stdout.write(process.versions.node)')
NODE_MAJOR="${NODE_VERSION%%.*}"
NODE_MINOR="${NODE_VERSION#*.}"
NODE_MINOR="${NODE_MINOR%%.*}"
if [[ "$NODE_MAJOR" -lt 18 ]] || [[ "$NODE_MAJOR" -eq 18 && "$NODE_MINOR" -lt 18 ]]; then
  # shellcheck disable=SC2059  # ANSI colour escape mixed with format specifiers
  printf "${RED}Error: Node.js >= 18.18.0 required (found ${NODE_VERSION}).${NC}\n" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BUNDLE="${SCRIPT_DIR}/dist/installer.js"

if [[ ! -f "$BUNDLE" ]]; then
  printf "dist/installer.js not found — building it from source (this runs 'pnpm install && pnpm run build', may take a minute, and requires network access)...\n"

  if ! command -v pnpm >/dev/null 2>&1; then
    # shellcheck disable=SC2059  # ANSI colour escape mixed with format specifiers
    printf "${RED}Error: pnpm is required to build the bundle from a fresh clone, but was not found on PATH. Install it via https://pnpm.io/installation, then either re-run ./install.sh or run 'pnpm install && pnpm run build' manually and re-run ./install.sh.${NC}\n" >&2
    exit 1
  fi

  # --frozen-lockfile ensures a fresh clone builds deterministically against the committed pnpm-lock.yaml.
  if ! (cd "$SCRIPT_DIR" && pnpm install --frozen-lockfile && pnpm run build); then
    # shellcheck disable=SC2059  # ANSI colour escape mixed with format specifiers
    printf "${RED}Error: automatic build failed. Fix the error above, then run 'pnpm install && pnpm run build' manually and re-run ./install.sh.${NC}\n" >&2
    exit 1
  fi

  if [[ ! -f "$BUNDLE" ]]; then
    # shellcheck disable=SC2059  # ANSI colour escape mixed with format specifiers
    printf "${RED}Error: build completed but dist/installer.js was not produced. The repository may be in an unexpected state.${NC}\n" >&2
    exit 1
  fi
fi

exec node "$BUNDLE" "$@"
