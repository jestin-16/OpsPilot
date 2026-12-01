# OpsPilot Cloudflare Hosting Cheatsheet

Quick reference commands to start, stop, restart, and monitor your OpsPilot hosting on Linux (Omarchy / Arch with `systemd` and Docker Compose).

---

## 🟢 1. START HOSTING

Run in your project directory (`/home/jestin/Projects/OpsPilot`):
```bash
# Start existing stopped containers (fastest)
docker compose start

# Or create/start all containers in the background
docker compose up -d

# Optional: include Grafana + Blackbox Exporter monitoring profile
docker compose --profile monitoring up -d
```

Start the Cloudflare Tunnel:
```bash
sudo systemctl start cloudflared
```

---

## 🔴 2. STOP HOSTING (FREE RAM)

Stop the Cloudflare Tunnel:
```bash
sudo systemctl stop cloudflared
```

Stop the OpsPilot containers (preserves database/Loki volumes and frees RAM; stopped containers stay stopped across reboots):
```bash
# Stop containers without removing them (fast to resume with `docker compose start`)
docker compose stop

# OR remove containers and network too (volumes like postgres_data & loki_data are kept)
docker compose down
```

### Boot Auto-Start Controls
```bash
# Prevent cloudflared from starting automatically on boot (and stop it now)
sudo systemctl disable --now cloudflared

# Re-enable cloudflared auto-start on boot (and start it now)
sudo systemctl enable --now cloudflared
```

---

## 🔄 3. RESTART & REBUILD

Restart OpsPilot containers:
```bash
docker compose restart
```

Rebuild and recreate containers after code or `.env` changes:
```bash
docker compose up -d --build
```

Restart the Cloudflare Tunnel:
```bash
sudo systemctl restart cloudflared
```

---

## 🔍 4. CHECK STATUS & LOGS

Check running Docker containers:
```bash
docker ps
```

Check Cloudflare Tunnel status and logs:
```bash
systemctl status cloudflared
journalctl -u cloudflared -f
```

View live logs from OpsPilot containers:
```bash
# All services
docker compose logs -f

# Specific services
docker compose logs -f frontend
docker compose logs -f core-service
docker compose logs -f observability-service
docker compose logs -f log-watcher-service
docker compose logs -f ai-service
```

---

## 🌐 5. ACCESS URLS

- **Public Production URL:** `https://opspilot.jestin16.dev`
- **Local Web UI & Nginx Edge Proxy:** `http://localhost` (also `http://localhost:8080`)
- **Core Service (Loopback):** `http://127.0.0.1:8082`
- **Observability Service (Loopback):** `http://127.0.0.1:8083`
- **Log Watcher Service (Loopback):** `http://127.0.0.1:8085`
- **AI Service (Loopback):** `http://127.0.0.1:8086`
- **PostgreSQL (Loopback):** `127.0.0.1:5432` (DB/User: `opspilot`)
- **Grafana (`--profile monitoring`):** `http://127.0.0.1:3000` (uses `GRAFANA_ADMIN_PASSWORD` from `.env`)
- **Blackbox Exporter (`--profile monitoring`):** `http://127.0.0.1:9115`
