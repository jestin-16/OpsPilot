#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Local Development Launcher (Linux)
# Starts backend services via Docker Compose (leaving port 80/8080 free if you stop frontend)
# and launches the Vite dev server on http://localhost:5173 with hot reload.
#
# Usage:
#   ./scripts/dev.sh            # Start backend containers + Vite dev server
#   ./scripts/dev.sh --fe-only  # Only start Vite dev server (assumes backend is already running)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

FE_ONLY=false
for arg in "$@"; do
  case "$arg" in
    --fe-only) FE_ONLY=true ;;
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

if [ "$FE_ONLY" = false ]; then
  echo "[1/2] Starting OpsPilot backend & data containers..."
  docker compose up -d postgres loki prometheus blackbox ai-service core-service observability-service log-watcher-service
fi

echo "[2/2] Starting Vite dev server on http://localhost:5173..."
cd "$REPO_ROOT/frontend"
exec npm run dev
