#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Full-Stack Stop Script (Linux)
#
# Usage:
#   ./stop.sh                 # Stop all OpsPilot Docker containers & local Vite dev server (keeps DB volumes)
#   ./stop.sh --down          # Remove containers & network too (still preserves postgres_data/loki_data volumes)
#   ./stop.sh --tunnel        # Also stop Cloudflare Tunnel (cloudflared)
#   ./stop.sh --runner        # Also stop GitHub Actions self-hosted runner
#   ./stop.sh --all           # Stop containers + tunnel + runner + local Vite dev server

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

TUNNEL_SERVICE="${OPSPILOT_TUNNEL_SERVICE:-cloudflared}"
RUNNER_SERVICE="${OPSPILOT_RUNNER_SERVICE:-actions.runner.jestin-16-OpsPilot.jestin.service}"

USE_DOWN=false
STOP_TUNNEL=false
STOP_RUNNER=false

usage() {
  cat <<'EOF'
OpsPilot Full-Stack Stop Script (Linux)

Usage:
  ./stop.sh                 # Stop all OpsPilot Docker containers & local Vite dev server (keeps DB volumes)
  ./stop.sh --down          # Remove containers & network too (still preserves postgres_data/loki_data volumes)
  ./stop.sh --tunnel        # Also stop Cloudflare Tunnel (cloudflared)
  ./stop.sh --runner        # Also stop GitHub Actions self-hosted runner
  ./stop.sh --all           # Stop containers + tunnel + runner + local Vite dev server
EOF
}

for arg in "$@"; do
  case "$arg" in
    --down) USE_DOWN=true ;;
    --tunnel) STOP_TUNNEL=true ;;
    --runner) STOP_RUNNER=true ;;
    --all)
      STOP_TUNNEL=true
      STOP_RUNNER=true
      ;;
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

stop_systemd_service() {
  local unit="$1"
  local label="$2"

  if ! command -v systemctl >/dev/null 2>&1; then
    return 0
  fi

  if systemctl is-active --quiet "$unit" 2>/dev/null; then
    echo "      Stopping $label ($unit)..."
    sudo systemctl stop "$unit"
  else
    echo "      $label ($unit) is already stopped."
  fi
}

echo "========================================="
echo "  OpsPilot Stop                          "
echo "========================================="

# 1. Stop local Vite dev server for this repo if running
if command -v pgrep >/dev/null 2>&1; then
  VITE_PIDS="$(pgrep -f "$REPO_ROOT/frontend/node_modules/.bin/vite" || true)"
  if [ -n "$VITE_PIDS" ]; then
    echo "[1/3] Stopping local Vite dev server..."
    kill $VITE_PIDS 2>/dev/null || true
  else
    echo "[1/3] No local Vite dev server running."
  fi
else
  echo "[1/3] Skipping Vite process check (pgrep unavailable)."
fi

# 2. Stop optional systemd services if requested
echo "[2/3] Checking system services..."
if [ "$STOP_TUNNEL" = true ]; then
  stop_systemd_service "$TUNNEL_SERVICE" "Cloudflare Tunnel"
fi
if [ "$STOP_RUNNER" = true ]; then
  stop_systemd_service "$RUNNER_SERVICE" "GitHub Actions Runner"
fi
if [ "$STOP_TUNNEL" = false ] && [ "$STOP_RUNNER" = false ]; then
  echo "      Skipping tunnel/runner (pass --tunnel, --runner, or --all to stop them)."
fi

# 3. Stop OpsPilot Docker Compose containers (preserving volumes)
echo "[3/3] Stopping OpsPilot Docker Compose stack..."
if ! command -v docker >/dev/null 2>&1; then
  echo "Warning: docker CLI not found." >&2
elif ! docker info >/dev/null 2>&1; then
  echo "      Docker daemon is not running; containers are already stopped."
else
  if [ "$USE_DOWN" = true ]; then
    docker compose --profile monitoring down
  else
    docker compose --profile monitoring stop
  fi
fi

# Notify if background host services are still active
if command -v systemctl >/dev/null 2>&1; then
  if [ "$STOP_TUNNEL" = false ] && systemctl is-active --quiet "$TUNNEL_SERVICE" 2>/dev/null; then
    echo "Note: $TUNNEL_SERVICE is still active. Run './stop.sh --tunnel' or './stop.sh --all' to stop it."
  fi
  if [ "$STOP_RUNNER" = false ] && systemctl is-active --quiet "$RUNNER_SERVICE" 2>/dev/null; then
    echo "Note: $RUNNER_SERVICE is still active. Run './stop.sh --runner' or './stop.sh --all' to stop it."
  fi
fi

echo "========================================="
echo "  OpsPilot STOPPED (data volumes kept)   "
echo "  Start again with: ./start.sh           "
echo "========================================="
