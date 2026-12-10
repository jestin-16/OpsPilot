#!/usr/bin/env bash
set -euo pipefail

# OpsPilot Full-Stack Start Script (Linux)
#
# Usage:
#   ./start.sh                     # Start all: Docker stack + Grafana monitoring + cloudflared + GitHub runner
#   ./start.sh --build             # Rebuild images and start everything
#   ./start.sh --no-monitoring     # Skip Grafana monitoring profile
#   ./start.sh --no-tunnel         # Do not start Cloudflare Tunnel (cloudflared)
#   ./start.sh --no-runner         # Do not start GitHub Actions self-hosted runner
#   ./start.sh --no-services       # Do not start cloudflared or GitHub Actions runner
#   ./start.sh --dev               # Start backend/data containers + Vite dev server (http://localhost:5173)
#   ./start.sh --no-wait           # Skip waiting for HTTP health readiness probe
#   ./start.sh --enable-autostart  # Enable boot auto-start for docker.service, cloudflared, and runner
#   ./start.sh --disable-autostart # Disable boot auto-start for docker.service, cloudflared, and runner (keeps docker.socket)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

# Ensure mise / user Node shims are on PATH for non-interactive shells (--dev mode)
for p in "$HOME/.local/share/mise/shims" "$HOME/.local/bin"; do
  if [ -d "$p" ] && [[ ":$PATH:" != *":$p:"* ]]; then
    export PATH="$p:$PATH"
  fi
done

TUNNEL_SERVICE="${OPSPILOT_TUNNEL_SERVICE:-cloudflared.service}"
RUNNER_SERVICE="${OPSPILOT_RUNNER_SERVICE:-actions.runner.jestin-16-OpsPilot.jestin.service}"

BUILD=false
EXPLICIT_MONITORING=""
EXPLICIT_TUNNEL=""
EXPLICIT_RUNNER=""
DEV_MODE=false
NO_WAIT=false
AUTOSTART_ACTION=""

usage() {
  cat <<'EOF'
OpsPilot Full-Stack Start Script (Linux)

Usage:
  ./start.sh                     # Start all: Docker stack + Grafana monitoring + cloudflared + GitHub runner
  ./start.sh --build             # Rebuild images and start everything
  ./start.sh --no-monitoring     # Skip Grafana monitoring profile
  ./start.sh --no-tunnel         # Do not start Cloudflare Tunnel (cloudflared)
  ./start.sh --no-runner         # Do not start GitHub Actions self-hosted runner
  ./start.sh --no-services       # Do not start cloudflared or GitHub Actions runner
  ./start.sh --monitoring        # Include Grafana monitoring profile (default outside --dev)
  ./start.sh --tunnel            # Start Cloudflare Tunnel (default outside --dev)
  ./start.sh --runner            # Start GitHub Actions self-hosted runner (default outside --dev)
  ./start.sh --all               # Start full stack + monitoring + tunnel + runner (default)
  ./start.sh --dev               # Start backend/data containers + Vite dev server (http://localhost:5173)
  ./start.sh --no-wait           # Skip waiting for HTTP health readiness probe
  ./start.sh --enable-autostart  # Enable boot auto-start for docker.service, cloudflared, and runner
  ./start.sh --disable-autostart # Disable boot auto-start for docker.service, cloudflared, and runner (keeps docker.socket)
EOF
}

for arg in "$@"; do
  case "$arg" in
    --build) BUILD=true ;;
    --monitoring) EXPLICIT_MONITORING=true ;;
    --no-monitoring) EXPLICIT_MONITORING=false ;;
    --tunnel) EXPLICIT_TUNNEL=true ;;
    --no-tunnel) EXPLICIT_TUNNEL=false ;;
    --runner) EXPLICIT_RUNNER=true ;;
    --no-runner) EXPLICIT_RUNNER=false ;;
    --no-services)
      EXPLICIT_TUNNEL=false
      EXPLICIT_RUNNER=false
      ;;
    --all)
      EXPLICIT_MONITORING=true
      EXPLICIT_TUNNEL=true
      EXPLICIT_RUNNER=true
      ;;
    --dev) DEV_MODE=true ;;
    --no-wait) NO_WAIT=true ;;
    --enable-autostart)
      if [ "$AUTOSTART_ACTION" = "disable" ]; then
        echo "Error: --enable-autostart and --disable-autostart cannot be combined." >&2
        exit 1
      fi
      AUTOSTART_ACTION="enable"
      ;;
    --disable-autostart)
      if [ "$AUTOSTART_ACTION" = "enable" ]; then
        echo "Error: --enable-autostart and --disable-autostart cannot be combined." >&2
        exit 1
      fi
      AUTOSTART_ACTION="disable"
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

if [ "$DEV_MODE" = true ]; then
  MONITORING="${EXPLICIT_MONITORING:-false}"
  TUNNEL="${EXPLICIT_TUNNEL:-false}"
  RUNNER="${EXPLICIT_RUNNER:-false}"
else
  MONITORING="${EXPLICIT_MONITORING:-true}"
  TUNNEL="${EXPLICIT_TUNNEL:-true}"
  RUNNER="${EXPLICIT_RUNNER:-true}"
fi

has_systemd() {
  command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]
}

unit_exists() {
  local unit="$1"
  [[ "$unit" != *.* ]] && unit="${unit}.service"
  command -v systemctl >/dev/null 2>&1 || return 1
  systemctl list-unit-files "$unit" --no-legend 2>/dev/null | grep -q .
}

start_systemd_service() {
  local unit="$1"
  local label="$2"

  if ! has_systemd; then
    echo "Warning: systemd unavailable; skipping $label ($unit)." >&2
    return 0
  fi

  if systemctl is-active --quiet "$unit" 2>/dev/null; then
    echo "      $label ($unit) is already active."
  elif unit_exists "$unit"; then
    echo "      Starting $label ($unit)..."
    sudo systemctl start "$unit"
  else
    echo "Warning: systemd unit '$unit' not found; skipping $label." >&2
  fi
}

report_optional_service() {
  local unit="$1"
  local label="$2"
  local flag="$3"
  local extra_note="${4:-}"

  if ! command -v systemctl >/dev/null 2>&1 || ! unit_exists "$unit"; then
    return 0
  fi

  if has_systemd && systemctl is-active --quiet "$unit" 2>/dev/null; then
    echo "      Note: $label ($unit) is already active.${extra_note:+ $extra_note}"
  elif systemctl is-enabled --quiet "$unit" 2>/dev/null; then
    echo "      Note: $label ($unit) is enabled for boot auto-start (currently stopped; pass $flag to start it now)."
  else
    echo "      $label ($unit) is stopped (pass $flag to start it)."
  fi
}

set_unit_autostart() {
  local unit="$1"
  local label="$2"
  local desired="$3" # enable or disable

  if ! command -v systemctl >/dev/null 2>&1 || ! unit_exists "$unit"; then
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

handle_host_services() {
  if [ "$TUNNEL" = true ]; then
    start_systemd_service "$TUNNEL_SERVICE" "Cloudflare Tunnel"
  else
    report_optional_service "$TUNNEL_SERVICE" "Cloudflare Tunnel" "--tunnel"
  fi

  if [ "$RUNNER" = true ]; then
    start_systemd_service "$RUNNER_SERVICE" "GitHub Actions Runner"
  else
    report_optional_service "$RUNNER_SERVICE" "GitHub Actions Runner" "--runner" "(git push triggers CI/CD auto-deploy)"
  fi

  if [ "$AUTOSTART_ACTION" = "enable" ]; then
    echo "      Enabling boot auto-start..."
    set_unit_autostart "docker.socket" "Docker Socket" "enable"
    set_unit_autostart "docker.service" "Docker Daemon" "enable"
    set_unit_autostart "$TUNNEL_SERVICE" "Cloudflare Tunnel" "enable"
    set_unit_autostart "$RUNNER_SERVICE" "GitHub Actions Runner" "enable"
  elif [ "$AUTOSTART_ACTION" = "disable" ]; then
    echo "      Disabling boot auto-start (keeping docker.socket enabled for on-demand Docker)..."
    set_unit_autostart "$TUNNEL_SERVICE" "Cloudflare Tunnel" "disable"
    set_unit_autostart "$RUNNER_SERVICE" "GitHub Actions Runner" "disable"
    set_unit_autostart "docker.service" "Docker Daemon" "disable"
    set_unit_autostart "docker.socket" "Docker Socket" "enable"
  fi
}

# Prevent container_name collisions and mixed bind mounts when containers were last created by another workdir (e.g. actions-runner).
reconcile_foreign_containers() {
  local -a existing_ids=()
  mapfile -t existing_ids < <(docker ps -aq --filter 'name=^/opspilot-' 2>/dev/null || true)
  [ "${#existing_ids[@]}" -eq 0 ] && return 0

  local -a foreign_ids=()
  local -a foreign_names=()
  local cid cname workdir project

  while IFS='|' read -r cid cname workdir project; do
    [ -z "$cid" ] && continue
    if [ "$workdir" != "$REPO_ROOT" ] || [ "$project" != "opspilot" ]; then
      foreign_ids+=("$cid")
      foreign_names+=("${cname#/} (${workdir:-unknown})")
    fi
  done < <(docker inspect --format '{{.Id}}|{{.Name}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{index .Config.Labels "com.docker.compose.project"}}' "${existing_ids[@]}" 2>/dev/null || true)

  if [ "${#foreign_ids[@]}" -gt 0 ]; then
    echo "      Replacing ${#foreign_ids[@]} OpsPilot container(s) owned by another directory/project (volumes preserved):"
    for fn in "${foreign_names[@]}"; do
      echo "        - $fn"
    done
    docker rm -f "${foreign_ids[@]}" >/dev/null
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

if has_systemd && unit_exists "docker.service"; then
  if systemctl is-active --quiet docker.service 2>/dev/null; then
    echo "[1/3] Docker daemon is running."
  elif systemctl is-active --quiet docker.socket 2>/dev/null; then
    echo "[1/3] Waking Docker daemon on demand via docker.socket..."
    if ! docker info >/dev/null 2>&1; then
      sudo systemctl start docker.service
    fi
  else
    echo "[1/3] Docker daemon is not running; starting docker.service..."
    sudo systemctl start docker.service
  fi
elif ! docker info >/dev/null 2>&1; then
  echo "Error: Docker daemon is not running and systemd is unavailable." >&2
  exit 1
else
  echo "[1/3] Docker daemon is running."
fi

reconcile_foreign_containers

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

  handle_host_services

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

handle_host_services

if [ "$NO_WAIT" = false ] && command -v curl >/dev/null 2>&1; then
  echo "[3/3] Waiting for local gateway & API readiness on http://127.0.0.1:80..."
  MAX_ATTEMPTS=45
  ATTEMPT=0
  HEALTHY=false

  while [ "$ATTEMPT" -lt "$MAX_ATTEMPTS" ]; do
    ATTEMPT=$((ATTEMPT + 1))
    FE_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:80" || true)
    API_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:80/api/v1/auth/health" || true)
    FE_CODE="${FE_CODE:-000}"
    API_CODE="${API_CODE:-000}"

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
if has_systemd && systemctl is-active --quiet "$TUNNEL_SERVICE" 2>/dev/null; then
  echo "  Public URL: https://opspilot.jestin16.dev"
fi
echo "  Stop with:  ./stop.sh                  "
echo "========================================="
