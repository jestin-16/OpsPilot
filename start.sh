#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Full-Stack Start Script (Linux)
#
# Usage:
#   ./start.sh                # Start full Docker stack (DB, observability, AI, backend, frontend)
#   ./start.sh --build        # Rebuild images and start the full stack
#   ./start.sh --monitoring   # Include Grafana monitoring profile (http://127.0.0.1:3000)
#   ./start.sh --tunnel       # Also start Cloudflare Tunnel (cloudflared)
#   ./start.sh --runner       # Also start GitHub Actions self-hosted runner
#   ./start.sh --all          # Start full stack + monitoring + tunnel + runner
#   ./start.sh --dev          # Start backend/data containers + Vite dev server (http://localhost:5173)
#   ./start.sh --no-wait      # Skip waiting for HTTP health readiness probe

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

# Ensure mise / user Node shims are on PATH for non-interactive shells (--dev mode)
for p in "$HOME/.local/share/mise/shims" "$HOME/.local/bin"; do
  if [ -d "$p" ] && [[ ":$PATH:" != *":$p:"* ]]; then
    export PATH="$p:$PATH"
  fi
done

TUNNEL_SERVICE="${OPSPILOT_TUNNEL_SERVICE:-cloudflared}"
RUNNER_SERVICE="${OPSPILOT_RUNNER_SERVICE:-actions.runner.jestin-16-OpsPilot.jestin.service}"

BUILD=false
MONITORING=false
TUNNEL=false
RUNNER=false
DEV_MODE=false
NO_WAIT=false

usage() {
  cat <<'EOF'
OpsPilot Full-Stack Start Script (Linux)

Usage:
  ./start.sh                # Start full Docker stack (DB, observability, AI, backend, frontend)
  ./start.sh --build        # Rebuild images and start the full stack
  ./start.sh --monitoring   # Include Grafana monitoring profile (http://127.0.0.1:3000)
  ./start.sh --tunnel       # Also start Cloudflare Tunnel (cloudflared)
  ./start.sh --runner       # Also start GitHub Actions self-hosted runner
  ./start.sh --all          # Start full stack + monitoring + tunnel + runner
  ./start.sh --dev          # Start backend/data containers + Vite dev server (http://localhost:5173)
  ./start.sh --no-wait      # Skip waiting for HTTP health readiness probe
EOF
}

for arg in "$@"; do
  case "$arg" in
    --build) BUILD=true ;;
    --monitoring) MONITORING=true ;;
    --tunnel) TUNNEL=true ;;
    --runner) RUNNER=true ;;
    --all)
      MONITORING=true
      TUNNEL=true
      RUNNER=true
      ;;
    --dev) DEV_MODE=true ;;
    --no-wait) NO_WAIT=true ;;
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

start_systemd_service() {
  local unit="$1"
  local label="$2"

  if ! command -v systemctl >/dev/null 2>&1; then
    echo "Warning: systemctl not available; skipping $label ($unit)." >&2
    return 0
  fi

  if systemctl is-active --quiet "$unit" 2>/dev/null; then
    echo "      $label ($unit) is already active."
  elif systemctl list-unit-files "$unit" --no-legend 2>/dev/null | grep -q .; then
    echo "      Starting $label ($unit)..."
    sudo systemctl start "$unit"
  else
    echo "Warning: systemd unit '$unit' not found; skipping $label." >&2
  fi
}

echo "========================================="
echo "  OpsPilot Start                         "
echo "========================================="

if [ ! -f "$REPO_ROOT/.env" ]; then
  if [ -f "$REPO_ROOT/.env.example" ]; then
    echo "Error: .env is missing. Copy .env.example to .env and configure required secrets first." >&2
  else
    echo "Error: .env is missing." >&2
  fi
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker CLI not found." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "[1/3] Docker daemon is not running; starting docker..."
  if command -v systemctl >/dev/null 2>&1; then
    sudo systemctl start docker
  else
    echo "Error: Docker daemon is not running and systemctl is unavailable." >&2
    exit 1
  fi
else
  echo "[1/3] Docker daemon is running."
fi

COMPOSE_ARGS=()
if [ "$MONITORING" = true ]; then
  COMPOSE_ARGS+=(--profile monitoring)
fi

UP_ARGS=(-d)
if [ "$BUILD" = true ]; then
  UP_ARGS+=(--build)
fi

if [ "$DEV_MODE" = true ]; then
  echo "[2/3] Starting OpsPilot backend & data containers (dev mode)..."
  DEV_SERVICES=(
    postgres
    loki
    prometheus
    blackbox
    ai-service
    core-service
    observability-service
    log-watcher-service
  )
  if [ "$MONITORING" = true ]; then
    DEV_SERVICES+=(grafana)
  fi
  docker compose "${COMPOSE_ARGS[@]}" up "${UP_ARGS[@]}" "${DEV_SERVICES[@]}"

  if [ "$TUNNEL" = true ]; then
    start_systemd_service "$TUNNEL_SERVICE" "Cloudflare Tunnel"
  fi
  if [ "$RUNNER" = true ]; then
    start_systemd_service "$RUNNER_SERVICE" "GitHub Actions Runner"
  fi

  echo "[3/3] Starting Vite dev server on http://localhost:5173..."
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: npm not found on PATH. Install Node.js or activate mise/nvm first." >&2
    exit 1
  fi
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -qx 'opspilot-frontend'; then
    echo "      Stopping Docker frontend container so local Vite dev server owns the UI..."
    docker compose stop frontend >/dev/null 2>&1 || true
  fi
  cd "$REPO_ROOT/frontend"
  exec npm run dev -- --host 0.0.0.0
fi

echo "[2/3] Starting OpsPilot Docker Compose stack..."
docker compose "${COMPOSE_ARGS[@]}" up "${UP_ARGS[@]}"

if [ "$TUNNEL" = true ]; then
  start_systemd_service "$TUNNEL_SERVICE" "Cloudflare Tunnel"
fi
if [ "$RUNNER" = true ]; then
  start_systemd_service "$RUNNER_SERVICE" "GitHub Actions Runner"
fi

if [ "$NO_WAIT" = false ] && command -v curl >/dev/null 2>&1; then
  echo "[3/3] Waiting for local gateway & API readiness on http://127.0.0.1:80..."
  MAX_ATTEMPTS=45
  ATTEMPT=0
  HEALTHY=false

  while [ "$ATTEMPT" -lt "$MAX_ATTEMPTS" ]; do
    ATTEMPT=$((ATTEMPT + 1))
    FE_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:80" || echo "000")
    API_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:80/api/v1/auth/health" || echo "000")

    FE_OK=false
    API_OK=false
    [ "$FE_CODE" = "200" ] && FE_OK=true
    if [ "$API_CODE" != "000" ] && [ "$API_CODE" != "502" ] && [ "$API_CODE" != "503" ] && [ "$API_CODE" != "504" ]; then
      API_OK=true
    fi

    if [ "$FE_OK" = true ] && [ "$API_OK" = true ]; then
      HEALTHY=true
      break
    fi

    echo "      [$ATTEMPT/$MAX_ATTEMPTS] Waiting (FE=$FE_CODE API=$API_CODE)..."
    sleep 2
  done

  if [ "$HEALTHY" = false ]; then
    echo "Warning: Stack started, but readiness probe timed out. Check: docker compose logs -f" >&2
    exit 1
  fi
else
  echo "[3/3] Skipping readiness wait."
fi

echo "========================================="
echo "  OpsPilot is RUNNING                    "
echo "  Local UI:   http://localhost           "
echo "  Alt Port:   http://localhost:8080      "
if [ "$MONITORING" = true ]; then
  echo "  Grafana:    http://127.0.0.1:3000      "
fi
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$TUNNEL_SERVICE" 2>/dev/null; then
  echo "  Public URL: https://opspilot.jestin16.dev"
fi
echo "  Stop with:  ./stop.sh                  "
echo "========================================="
