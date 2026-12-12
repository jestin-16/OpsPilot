#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Full-Stack Stop Script (Linux)
#
# Usage:
#   ./stop.sh                     # Stop all OpsPilot containers (all workdirs), Vite, cloudflared, runner, & Docker daemon
#   ./stop.sh --down              # Also remove OpsPilot containers & network (preserves postgres_data/loki_data volumes)
#   ./stop.sh --keep-docker       # Keep docker.service & containerd.service running
#   ./stop.sh --keep-services     # Keep cloudflared and GitHub Actions runner running
#   ./stop.sh --keep-tunnel       # Keep Cloudflare Tunnel (cloudflared) running
#   ./stop.sh --keep-runner       # Keep GitHub Actions self-hosted runner running
#   ./stop.sh --disable-autostart # Disable boot auto-start for cloudflared, runner, and docker.service (keeps docker.socket)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

TUNNEL_SERVICE="${OPSPILOT_TUNNEL_SERVICE:-cloudflared.service}"
RUNNER_SERVICE="${OPSPILOT_RUNNER_SERVICE:-actions.runner.jestin-16-OpsPilot.jestin.service}"

USE_DOWN=false
STOP_TUNNEL=true
STOP_RUNNER=true
STOP_DOCKER=true
DISABLE_AUTOSTART=false

usage() {
  cat <<'EOF'
OpsPilot Full-Stack Stop Script (Linux)

Usage:
  ./stop.sh                     # Stop all OpsPilot containers (all workdirs), Vite, cloudflared, runner, & Docker daemon
  ./stop.sh --down              # Also remove OpsPilot containers & network (preserves postgres_data/loki_data volumes)
  ./stop.sh --keep-docker       # Keep docker.service & containerd.service running
  ./stop.sh --keep-services     # Keep cloudflared and GitHub Actions runner running
  ./stop.sh --keep-tunnel       # Keep Cloudflare Tunnel (cloudflared) running
  ./stop.sh --keep-runner       # Keep GitHub Actions self-hosted runner running
  ./stop.sh --tunnel            # Stop Cloudflare Tunnel (default)
  ./stop.sh --runner            # Stop GitHub Actions self-hosted runner (default)
  ./stop.sh --docker            # Stop docker.service & containerd.service if idle (default)
  ./stop.sh --full              # Stop everything (default)
  ./stop.sh --all               # Alias for --full (default)
  ./stop.sh --disable-autostart # Disable boot auto-start for cloudflared, runner, and docker.service (keeps docker.socket)
EOF
}

for arg in "$@"; do
  case "$arg" in
    --down) USE_DOWN=true ;;
    --keep-docker) STOP_DOCKER=false ;;
    --keep-services)
      STOP_TUNNEL=false
      STOP_RUNNER=false
      ;;
    --keep-tunnel) STOP_TUNNEL=false ;;
    --keep-runner) STOP_RUNNER=false ;;
    --tunnel) STOP_TUNNEL=true ;;
    --runner) STOP_RUNNER=true ;;
    --docker|--full|--all) STOP_DOCKER=true ;;
    --disable-autostart|--disable) DISABLE_AUTOSTART=true ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      usage >&2
      exit 1
      ;;
  esac
done

has_systemd() {
  command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]
}

unit_exists() {
  local unit="$1"
  [[ "$unit" != *.* ]] && unit="${unit}.service"
  command -v systemctl >/dev/null 2>&1 || return 1
  systemctl list-unit-files "$unit" --no-legend 2>/dev/null | grep -q .
}

# Check docker.service via systemd first so we do not wake dockerd via docker.socket when it is already stopped.
is_docker_running() {
  if has_systemd && unit_exists "docker.service"; then
    systemctl is-active --quiet docker.service 2>/dev/null
    return $?
  fi
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

# Capture the CLI status directly. Process substitution hides docker ps failures.
list_opspilot_ids() {
  local -n ids="$1"
  local output
  if ! output="$(docker ps "$2" --filter 'name=^/opspilot-')"; then
    echo "Error: Cannot verify OpsPilot containers. Aborting shutdown." >&2
    return 1
  fi
  ids=()
  if [[ -n "$output" ]]; then
    mapfile -t ids <<< "$output"
  fi
}

stop_systemd_service() {
  local unit="$1"
  local label="$2"

  if ! has_systemd; then
    echo "      systemd unavailable; skipping $label ($unit)."
    return 0
  fi

  if systemctl is-active --quiet "$unit" 2>/dev/null; then
    echo "      Stopping $label ($unit)..."
    sudo systemctl stop "$unit"
  elif unit_exists "$unit"; then
    echo "      $label ($unit) is already stopped."
  else
    echo "      $label ($unit) not installed; skipping."
  fi
}

set_unit_autostart() {
  local unit="$1"
  local label="$2"
  local desired="$3" # enable or disable

  if ! command -v systemctl >/dev/null 2>&1; then
    return 0
  fi
  if ! unit_exists "$unit"; then
    echo "      $label ($unit) not installed; skipping."
    return 0
  fi

  local currently_enabled=false
  if systemctl is-enabled --quiet "$unit" 2>/dev/null; then
    currently_enabled=true
  fi

  if [ "$desired" = "disable" ]; then
    if [ "$currently_enabled" = true ]; then
      echo "      Disabling boot auto-start for $label ($unit)..."
      sudo systemctl disable "$unit" >/dev/null
    else
      echo "      $label ($unit) boot auto-start is already disabled."
    fi
  else
    if [ "$currently_enabled" = false ]; then
      echo "      Enabling boot auto-start for $label ($unit)..."
      sudo systemctl enable "$unit" >/dev/null
    else
      echo "      $label ($unit) boot auto-start is already enabled."
    fi
  fi
}

format_unit_summary() {
  local unit="$1"
  local active_state="unknown"
  local enabled_state="unknown"

  if ! command -v systemctl >/dev/null 2>&1; then
    echo "unavailable"
    return 0
  fi
  if ! unit_exists "$unit"; then
    echo "not installed"
    return 0
  fi

  if has_systemd; then
    if systemctl is-active --quiet "$unit" 2>/dev/null; then
      active_state="active"
    else
      active_state="stopped"
    fi
  else
    active_state="systemd-offline"
  fi

  enabled_state="$(systemctl is-enabled "$unit" 2>/dev/null || true)"
  [ -z "$enabled_state" ] && enabled_state="unknown"

  echo "${active_state} (autostart: ${enabled_state})"
}

echo "========================================="
echo "  OpsPilot Stop                          "
echo "========================================="

# 1. Stop local Vite dev server for this repo if running
if command -v pgrep >/dev/null 2>&1; then
  VITE_PIDS="$(pgrep -f "$REPO_ROOT/frontend/node_modules/.bin/vite" || true)"
  if [ -n "$VITE_PIDS" ]; then
    echo "[1/4] Stopping local Vite dev server..."
    kill $VITE_PIDS 2>/dev/null || true
  else
    echo "[1/4] No local Vite dev server running."
  fi
else
  echo "[1/4] Skipping Vite process check (pgrep unavailable)."
fi

# 2. Stop runner and tunnel before containers so a git push cannot silently restart the stack
echo "[2/4] Stopping host services..."
if [ "$STOP_RUNNER" = true ]; then
  stop_systemd_service "$RUNNER_SERVICE" "GitHub Actions Runner"
else
  echo "      Keeping GitHub Actions Runner ($RUNNER_SERVICE) as requested."
fi
if [ "$STOP_TUNNEL" = true ]; then
  stop_systemd_service "$TUNNEL_SERVICE" "Cloudflare Tunnel"
else
  echo "      Keeping Cloudflare Tunnel ($TUNNEL_SERVICE) as requested."
fi

# 3. Stop ALL OpsPilot containers across all Compose working directories (preserving volumes)
echo "[3/4] Stopping OpsPilot containers..."
if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker CLI missing. Cannot verify container state." >&2
  exit 1
elif ! is_docker_running; then
  if ! has_systemd || ! unit_exists docker.service || [[ "$(systemctl is-active docker.service 2>/dev/null || true)" != inactive ]]; then
    echo "Error: Cannot determine Docker daemon state. Aborting shutdown." >&2
    exit 1
  fi
  echo "      Docker daemon is inactive. Skipping container checks."
else
  if [ "$USE_DOWN" = true ]; then
    docker compose --profile monitoring down || true
  else
    docker compose --profile monitoring stop || true
  fi

  # Sweep any remaining opspilot-* containers started from another workdir (e.g. actions-runner)
  list_opspilot_ids REMAINING_RUNNING -q
  if [ "${#REMAINING_RUNNING[@]}" -gt 0 ]; then
    echo "      Stopping ${#REMAINING_RUNNING[@]} remaining OpsPilot container(s) from other working directories..."
    docker ps --filter 'name=^/opspilot-' --format '        - {{.Names}} ({{.Label "com.docker.compose.project.working_dir"}})' || true
    docker stop "${REMAINING_RUNNING[@]}" >/dev/null
  fi

  if [ "$USE_DOWN" = true ]; then
    list_opspilot_ids REMAINING_ALL -aq
    if [ "${#REMAINING_ALL[@]}" -gt 0 ]; then
      echo "      Removing ${#REMAINING_ALL[@]} remaining OpsPilot container(s) (volumes preserved)..."
      docker rm -f "${REMAINING_ALL[@]}" >/dev/null
    fi
    docker network rm opspilot_default >/dev/null 2>&1 || true
  fi

  list_opspilot_ids STILL_RUNNING -q
  if [ "${#STILL_RUNNING[@]}" -gt 0 ]; then
    echo "Error: Some OpsPilot containers are still running:" >&2
    docker ps --filter 'name=^/opspilot-' --format '  - {{.Names}} ({{.Status}})' >&2
    exit 1
  fi
fi

# 4. Optionally stop Docker daemon / containerd and configure boot auto-start
echo "[4/4] Checking Docker daemon & boot auto-start..."
if [ "$STOP_DOCKER" = true ]; then
  if command -v docker >/dev/null 2>&1 && is_docker_running; then
    # A container may have restarted since the previous check.
    if ! OTHER_RUNNING="$(docker ps --format '{{.Names}}')"; then
      echo "Error: Cannot verify Docker is idle. Leaving Docker and containerd running." >&2
      exit 1
    fi
    if [ -n "$OTHER_RUNNING" ]; then
      echo "      Warning: Skipping Docker daemon stop because containers are still running:"
      while IFS= read -r cname; do
        [ -n "$cname" ] && echo "        - $cname"
      done <<< "$OTHER_RUNNING"
    else
      stop_systemd_service "docker.service" "Docker Daemon"
      stop_systemd_service "containerd.service" "containerd"
    fi
  else
    echo "      Docker unavailable. Leaving containerd unchanged."
  fi
else
  if is_docker_running; then
    echo "      Keeping Docker daemon running as requested (--keep-docker)."
  else
    echo "      Docker daemon is already stopped."
  fi
fi

if [ "$DISABLE_AUTOSTART" = true ]; then
  echo "      Applying zero-overhead boot auto-start settings..."
  set_unit_autostart "$TUNNEL_SERVICE" "Cloudflare Tunnel" "disable"
  set_unit_autostart "$RUNNER_SERVICE" "GitHub Actions Runner" "disable"
  set_unit_autostart "docker.service" "Docker Daemon" "disable"
  set_unit_autostart "docker.socket" "Docker Socket (on-demand)" "enable"
fi

# Status summary
RUNNING_COUNT=0
STOPPED_COUNT=0
if command -v docker >/dev/null 2>&1 && is_docker_running; then
  list_opspilot_ids RUNNING_IDS -q
  list_opspilot_ids ALL_IDS -aq
  RUNNING_COUNT="${#RUNNING_IDS[@]}"
  if (( RUNNING_COUNT > 0 )); then
    echo "Error: OpsPilot containers restarted during shutdown." >&2
    exit 1
  fi
  STOPPED_COUNT=$(( ${#ALL_IDS[@]} - RUNNING_COUNT ))
  CONTAINER_SUMMARY="${RUNNING_COUNT} running (${STOPPED_COUNT} stopped, volumes preserved)"
else
  CONTAINER_SUMMARY="0 running (Docker daemon stopped, volumes preserved)"
fi

echo "========================================="
echo "  OpsPilot STOPPED                       "
echo "-----------------------------------------"
echo "  OpsPilot containers : $CONTAINER_SUMMARY"
echo "  Cloudflare Tunnel   : $(format_unit_summary "$TUNNEL_SERVICE")"
echo "  GitHub Runner       : $(format_unit_summary "$RUNNER_SERVICE")"
echo "  Docker Daemon       : $(format_unit_summary "docker.service")"
echo "  Docker Socket       : $(format_unit_summary "docker.socket")"
echo "  containerd          : $(format_unit_summary "containerd.service")"
if has_systemd && systemctl is-active --quiet docker.service 2>/dev/null && [ "$STOP_DOCKER" = false ]; then
  echo "  Tip: Pass --docker (or --full) to stop dockerd/containerd when idle."
fi
echo "  Start again with    : ./start.sh"
echo "========================================="
