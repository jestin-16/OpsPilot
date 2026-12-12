#!/usr/bin/env bash
# Exercise shutdown without contacting Docker, systemd or local processes.
set -euo pipefail
cd "$(dirname "$0")/.."
pgrep() { return 1; }
sudo() { echo "unexpected sudo" >&2; exit 1; }
systemctl() { return 1; }
docker() {
  case "$1 ${2-}" in
    'ps -q'|'ps -aq')
      [[ "$scenario" != inventory_failure ]] || return 1
      if [[ "$scenario" == remaining ]]; then echo abc; fi ;;
    'ps --format')
      [[ "$scenario" != idle_failure ]] || return 1
      if [[ "$scenario" == busy ]]; then echo database; fi ;;
    'stop abc') echo 'mock stop' >&2 ;;
    'info '|'compose --profile'|'ps --filter') ;;
    *) echo "unexpected docker command $*" >&2; return 1 ;;
  esac
}
export -f docker pgrep systemctl sudo
export scenario
check() {
  scenario="$1"
  local output status=0
  output="$(bash stop.sh --keep-services 2>&1)" || status=$?
  if [[ "$status" != "$2" || "$output" != *"$3"* ]]; then
    echo "Failed $scenario ($status): $output" >&2
    exit 1
  fi
  echo "Passed $scenario"
}
check inventory_failure 1 'Cannot verify OpsPilot containers'
check idle_failure 1 'Cannot verify Docker is idle'
check remaining 1 'Some OpsPilot containers are still running'
check busy 0 'Skipping Docker daemon stop'
check idle 0 '0 running (0 stopped'
