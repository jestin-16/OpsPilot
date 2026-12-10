# OpsPilot Hosting & Toggle Cheatsheet

Quick reference commands to turn OpsPilot hosting **on**, **off** (to free RAM/CPU), switch to **local dev**, and control **boot auto-start** on Linux (Omarchy / Arch with `systemd` and Docker Compose).

---

## ⚡ 0. ONE-COMMAND START & STOP

From `/home/jestin/Projects/OpsPilot`:

```bash
./start.sh              # Start all: Docker stack + Grafana + cloudflared + GitHub runner
./start.sh --no-services # Start Docker stack + Grafana without cloudflared or GitHub runner
./start.sh --dev        # Start backend containers + Vite dev server (:5173)

./stop.sh               # Stop all OpsPilot containers (all workdirs) + Vite + cloudflared + GitHub runner + Docker daemon (if idle)
./stop.sh --keep-docker # Stop OpsPilot stack/services while keeping docker.service running
./stop.sh --keep-services # Stop OpsPilot containers/Vite while keeping cloudflared & GitHub runner running
```

Run `./start.sh --help` or `./stop.sh --help` for all flags (`--build`, `--no-monitoring`, `--no-tunnel`, `--no-runner`, `--down`, `--keep-docker`, `--enable-autostart`, `--disable-autostart`).

---

## 🟢 1. TURN ON HOSTING (PRODUCTION)

Run in `/home/jestin/Projects/OpsPilot`:

```bash
# 1. Ensure Docker daemon is running (if disabled at boot)
sudo systemctl start docker

# 2. Start existing stopped containers (fastest)
docker compose start

# Or create/start all containers in the background
docker compose up -d

# Optional: include Grafana monitoring profile
docker compose --profile monitoring up -d

# 3. Start Cloudflare Tunnel (exposes https://opspilot.jestin16.dev)
sudo systemctl start cloudflared

# 4. (Optional) Start GitHub Actions auto-deploy runner
sudo systemctl start actions.runner.jestin-16-OpsPilot.jestin.service
```

One-line full deploy / update from this machine:
```bash
./scripts/deploy.sh                 # git pull + rebuild changed/all + health check
./scripts/deploy.sh --no-pull       # deploy current local changes without git pull
./scripts/deploy.sh --frontend-only # fast rebuild & restart of frontend only
```

---

## 🔴 2. TURN OFF HOSTING (FREE RAM)

Stop public ingress, auto-deploy runner, and containers cleanly (preserves `postgres_data` and `loki_data` volumes):

```bash
# 1. Stop Cloudflare Tunnel (takes https://opspilot.jestin16.dev offline)
sudo systemctl stop cloudflared

# 2. (Optional) Stop GitHub Actions runner so pushes won't wake builds until started
sudo systemctl stop actions.runner.jestin-16-OpsPilot.jestin.service

# 3. Stop OpsPilot containers without removing them (fast resume with `docker compose start`)
docker compose stop

# OR remove containers and network too (volumes like postgres_data & loki_data are kept)
docker compose down
```

---

## ⚙️ 3. BOOT AUTO-START CONTROLS

Choose whether OpsPilot services start automatically when you boot your machine, or stay off until you turn them on manually:

```bash
# Disable auto-start on boot (and stop immediately) — zero-overhead idle boots (keeps docker.socket on-demand)
./stop.sh --disable-autostart
# Or manually:
sudo systemctl disable --now cloudflared
sudo systemctl disable --now actions.runner.jestin-16-OpsPilot.jestin.service
sudo systemctl disable --now docker.service
sudo systemctl enable docker.socket

# Re-enable auto-start on boot (and start immediately)
./start.sh --enable-autostart
# Or manually:
sudo systemctl enable --now docker.service
sudo systemctl enable --now cloudflared
sudo systemctl enable --now actions.runner.jestin-16-OpsPilot.jestin.service
```

*(Note: containers started with `docker compose up -d` have `restart: unless-stopped`, so if you run `docker compose stop` before shutting down, they stay stopped on reboot even when `docker.service` is enabled.)*

---

## 💻 4. LOCAL DEVELOPMENT MODE (`localhost:5173`)

Run Vite with hot reload against the local microservices without needing to rebuild Docker images on every UI edit:

```bash
# Starts backend & data containers (if not running) + Vite dev server on :5173
./scripts/dev.sh

# If backend containers are already running:
./scripts/dev.sh --fe-only
```

---

## 🔄 5. RESTART & REBUILD

```bash
# Restart all OpsPilot containers
docker compose restart

# Rebuild and recreate containers after code or `.env` changes
docker compose up -d --build

# Fast rebuild of just the frontend
./scripts/deploy.sh --frontend-only

# Restart Cloudflare Tunnel or GitHub Runner
sudo systemctl restart cloudflared
sudo systemctl restart actions.runner.jestin-16-OpsPilot.jestin.service
```

---

## 🔍 6. CHECK STATUS & LOGS

```bash
# Check running Docker containers
docker ps

# Check systemd service status (Cloudflare Tunnel + GitHub Runner)
systemctl status cloudflared actions.runner.jestin-16-OpsPilot.jestin.service

# Follow Cloudflare Tunnel or Runner logs
journalctl -u cloudflared -f
journalctl -u actions.runner.jestin-16-OpsPilot.jestin.service -f

# View live container logs
docker compose logs -f
docker compose logs -f frontend
docker compose logs -f core-service
docker compose logs -f observability-service
docker compose logs -f log-watcher-service
docker compose logs -f ai-service
```

---

## 🌐 7. ACCESS URLS & DATABASE

- **Public Production URL:** `https://opspilot.jestin16.dev`
- **Local Production UI & Nginx Edge Proxy:** `http://localhost` (also `http://localhost:8080`)
- **Local Vite Dev Server (`./scripts/dev.sh`):** `http://localhost:5173`
- **Core Service (Loopback):** `http://127.0.0.1:8082`
- **Observability Service (Loopback):** `http://127.0.0.1:8083`
- **Log Watcher Service (Loopback):** `http://127.0.0.1:8085`
- **AI Service (Loopback):** `http://127.0.0.1:8086`
- **PostgreSQL (Loopback):** `127.0.0.1:5432` (DB/User: `opspilot`)
- **Grafana (`--profile monitoring`):** `http://127.0.0.1:3000` (uses `GRAFANA_ADMIN_PASSWORD` from `.env`)
- **Blackbox Exporter:** `http://127.0.0.1:9115`
