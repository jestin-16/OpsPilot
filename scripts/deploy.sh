#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Production Deployment Script (Linux / Docker Compose / Cloudflared)
# Usage:
#   ./scripts/deploy.sh                  # Pull latest main, rebuild & start stack
#   ./scripts/deploy.sh --no-pull        # Deploy current local commits/files without git pull
#   ./scripts/deploy.sh --frontend-only  # Rebuild and restart only the frontend Nginx container
#   ./scripts/deploy.sh --monitoring     # Include Grafana & Blackbox Exporter (--profile monitoring)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

NO_PULL=false
FRONTEND_ONLY=false
MONITORING=false

for arg in "$@"; do
  case "$arg" in
    --no-pull) NO_PULL=true ;;
    --frontend-only) FRONTEND_ONLY=true ;;
    --monitoring) MONITORING=true ;;
    -h|--help)
      sed -n '3,10p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "========================================="
echo "  OpsPilot Production Deploy (Linux)     "
echo "========================================="
echo "[1/6] Working in: $REPO_ROOT"

if [ ! -f "$REPO_ROOT/.env" ]; then
  if [ -f "$REPO_ROOT/.env.example" ]; then
    echo "[2/6] .env missing — creating from .env.example..."
    cp "$REPO_ROOT/.env.example" "$REPO_ROOT/.env"
    echo "      Set JWT_SECRET, OPSPILOT_ENCRYPTION_KEY, and GRAFANA_ADMIN_PASSWORD in .env before running." >&2
    exit 1
  else
    echo "Error: .env and .env.example are both missing." >&2
    exit 1
  fi
fi
echo "[2/6] Environment file (.env) confirmed."

if [ "$NO_PULL" = false ] && [ -d "$REPO_ROOT/.git" ]; then
  if [ -n "$(git status --porcelain)" ]; then
    echo "[3/6] Working tree has local changes; skipping git pull (pass --no-pull to silence)."
  else
    BRANCH="$(git rev-parse --abbrev-ref HEAD)"
    echo "[3/6] Syncing branch '$BRANCH' with origin..."
    git fetch origin "$BRANCH"
    git pull --ff-only origin "$BRANCH"
    echo "      Updated to commit $(git rev-parse --short HEAD)."
  fi
else
  echo "[3/6] Skipping git pull; deploying current local workspace."
fi

COMPOSE_ARGS=()
if [ "$MONITORING" = true ]; then
  COMPOSE_ARGS+=(--profile monitoring)
fi

echo "[4/6] Building and starting Docker Compose production stack..."
if [ "$FRONTEND_ONLY" = true ]; then
  docker compose "${COMPOSE_ARGS[@]}" build frontend
  docker compose "${COMPOSE_ARGS[@]}" up -d frontend
else
  docker compose "${COMPOSE_ARGS[@]}" up -d --build
fi
docker compose restart frontend >/dev/null

echo "[5/6] Checking Cloudflare Tunnel (cloudflared)..."
if command -v systemctl >/dev/null 2>&1; then
  if systemctl is-active --quiet cloudflared 2>/dev/null; then
    echo "      cloudflared service is active."
  elif systemctl list-unit-files cloudflared.service >/dev/null 2>&1; then
    echo "      cloudflared service is not active. Start it with: sudo systemctl start cloudflared"
  else
    echo "      cloudflared systemd unit not found (only local http://localhost will be served)."
  fi
fi

echo "[6/6] Verifying local gateway & API readiness on http://127.0.0.1:80..."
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
  sleep 3
done

if [ "$HEALTHY" = true ]; then
  echo "========================================="
  echo " Deployment SUCCESSFUL!"
  echo " Local Production UI: http://localhost"
  echo " Public URL:          https://opspilot.jestin16.dev"
  echo "========================================="
else
  echo "Warning: Deployment finished, but health probe timed out. Check: docker compose logs -f" >&2
  exit 1
fi

docker image prune -f >/dev/null 2>&1 || true
