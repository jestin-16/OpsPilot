"""
Disposable isolated 9-service Docker Compose stack for OpsPilot Phase 2 E2E tests.

Guarantees zero side effects on any pre-existing host containers or volumes:
- Unique Compose project name (`opspilot-e2e-<hex>`) and zero `container_name`
- `tmpfs` storage for PostgreSQL, Loki, and Prometheus (no named volumes)
- Temporary random secrets generated per run
- Dynamic loopback port bound to 127.0.0.1 only
- Read-only mounts of locally built backend jars, `frontend/dist`, and `ai-service`
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from typing import Any, Callable, Optional, TypeVar
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

T = TypeVar("T")

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"
AI_SERVICE_DIR = ROOT / "ai-service"
ANOMALY_SOURCE_UUID = "00000000-0000-4000-8000-000000000001"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _latest_jar(service: str) -> Path:
    candidates = sorted(
        (p for p in (BACKEND_DIR / service / "target").glob(f"{service}-*.jar") if not p.name.endswith(".original")),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    if not candidates:
        raise FileNotFoundError(
            f"Missing built jar for {service}. Run: cd backend && ./mvnw -B -pl {service} -am package -DskipTests"
        )
    return candidates[0]


def _wait_for(label: str, predicate: Callable[[], T], timeout_s: float = 120.0, poll_s: float = 1.0) -> T:
    deadline = time.monotonic() + timeout_s
    last_err: Optional[Exception] = None
    while time.monotonic() < deadline:
        try:
            result = predicate()
            if result:
                return result
        except Exception as exc:
            last_err = exc
        time.sleep(poll_s)
    raise TimeoutError(f"Timed out waiting for {label} after {timeout_s}s (last error: {last_err})")


def _openmetrics_telemetry(project_id: int = 1, environment: str = "Production", source: str = ANOMALY_SOURCE_UUID) -> str:
    """Generate 66 minute-aligned baseline + memory-pressure samples for deterministic anomaly detection."""
    end = (int(time.time()) // 60) * 60
    labels = f'project="{project_id}",environment="{environment}",source="{source}"'
    lines: list[str] = []
    for metric, normal, recent in (
        ("node_memory_MemTotal_bytes", 1000, 1000),
        ("node_memory_MemAvailable_bytes", 800, 50),
        ("container_memory_usage_bytes", 200, 950),
    ):
        for age in range(65, -1, -1):
            value = recent if age < 6 else normal
            lines.append(f"{metric}{{{labels}}} {value} {end - age * 60}")
    lines.append("# EOF")
    return "\n".join(lines) + "\n"


def _build_compose_yaml(
    *,
    port: int,
    db_user: str,
    db_pass: str,
    jwt_secret: str,
    enc_key: str,
    core_jar: Path,
    obs_jar: Path,
    watcher_jar: Path,
    nginx_conf: Path,
    frontend_dist: Path,
    blackbox_yml: Path,
    loki_yml: Path,
    prom_samples: Path,
    ai_dir: Path,
) -> str:
    return f"""services:
  postgres:
    image: postgres:15-alpine
    environment:
      POSTGRES_DB: opspilot_e2e
      POSTGRES_USER: {db_user}
      POSTGRES_PASSWORD: {db_pass}
    tmpfs:
      - /var/lib/postgresql/data:mode=700
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U {db_user} -d opspilot_e2e"]
      interval: 2s
      timeout: 3s
      retries: 30

  prometheus:
    image: prom/prometheus:v3.14.0
    tmpfs:
      - /prometheus:mode=1777
    volumes:
      - {prom_samples}:/tmp/samples:ro
    entrypoint: ["/bin/sh", "-ec"]
    command:
      - |
        promtool tsdb create-blocks-from openmetrics /tmp/samples /prometheus
        printf 'scrape_configs: []\\n' >/tmp/prom.yml
        exec prometheus --config.file=/tmp/prom.yml --storage.tsdb.path=/prometheus --web.enable-remote-write-receiver
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:9090/-/ready >/dev/null 2>&1 || exit 1"]
      interval: 2s
      timeout: 3s
      retries: 30

  loki:
    image: grafana/loki:3.0.0
    command: ["-config.file=/etc/loki/loki-config.yml"]
    tmpfs:
      - /loki:mode=1777
    volumes:
      - {loki_yml}:/etc/loki/loki-config.yml:ro

  blackbox:
    image: prom/blackbox-exporter:v0.28.0
    command: ["--config.file=/config/blackbox.yml"]
    volumes:
      - {blackbox_yml}:/config/blackbox.yml:ro

  ai-service:
    image: opspilot-ai-service:latest
    volumes:
      - {ai_dir}/service.py:/app/service.py:ro
      - {ai_dir}/engine.py:/app/engine.py:ro
      - {ai_dir}/agent.py:/app/agent.py:ro
      - {ai_dir}/model_def.py:/app/model_def.py:ro
      - {ai_dir}/models:/app/models:ro
      - {ai_dir}/data:/app/data:ro
    environment:
      - PORT=8086
      - PYTHONUNBUFFERED=1
      - OLLAMA_BASE_URL=
    healthcheck:
      test: ["CMD-SHELL", "python -c \\"import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:8086/api/v1/ai/health', timeout=2); exit(0 if r.status==200 else 1)\\""]
      interval: 3s
      timeout: 5s
      retries: 30

  core-service:
    image: opspilot-core-service:latest
    depends_on:
      postgres:
        condition: service_healthy
      prometheus:
        condition: service_healthy
    volumes:
      - {core_jar}:/app/app.jar:ro
    environment:
      - JAVA_TOOL_OPTIONS=-Xms64m -Xmx320m -XX:+UseG1GC -Duser.timezone=UTC
      - SPRING_DATASOURCE_URL=jdbc:postgresql://postgres:5432/opspilot_e2e
      - SPRING_DATASOURCE_USERNAME={db_user}
      - SPRING_DATASOURCE_PASSWORD={db_pass}
      - OPSPILOT_ENCRYPTION_KEY={enc_key}
      - JWT_SECRET={jwt_secret}
      - AUTH_COOKIE_SECURE=false
      - DEMO_USERS_ENABLED=false
      - KUBERNETES_ENABLED=false
      - PROMETHEUS_ENABLED=true
      - PROMETHEUS_URL=http://prometheus:9090
      - LOKI_ENABLED=false
      - OPSPILOT_AI_SERVICE_URL=http://ai-service:8086
      - OPSPILOT_ALERT_EVALUATION_MS=2000
      - OPSPILOT_ANOMALY_SCAN_MS=5000
    healthcheck:
      test: ["CMD-SHELL", "curl -fsS http://127.0.0.1:8082/api/v1/auth/health >/dev/null || wget -qO- http://127.0.0.1:8082/api/v1/auth/health >/dev/null"]
      interval: 3s
      timeout: 3s
      retries: 40

  observability-service:
    image: opspilot-observability-service:latest
    depends_on:
      postgres:
        condition: service_healthy
      loki:
        condition: service_started
      ai-service:
        condition: service_healthy
    volumes:
      - {obs_jar}:/app/app.jar:ro
    environment:
      - JAVA_TOOL_OPTIONS=-Xms64m -Xmx320m -XX:+UseG1GC -Duser.timezone=UTC
      - SPRING_DATASOURCE_URL=jdbc:postgresql://postgres:5432/opspilot_e2e
      - SPRING_DATASOURCE_USERNAME={db_user}
      - SPRING_DATASOURCE_PASSWORD={db_pass}
      - OPSPILOT_ENCRYPTION_KEY={enc_key}
      - JWT_SECRET={jwt_secret}
      - KUBERNETES_ENABLED=false
      - PROMETHEUS_URL=http://prometheus:9090
      - LOKI_ENABLED=true
      - LOKI_URL=http://loki:3100
      - OPSPILOT_AI_SERVICE_URL=http://ai-service:8086
      - OPSPILOT_ALERT_EVALUATION_MS=2000
      - OPSPILOT_INGEST_RATE_LIMIT_CAPACITY=20
      - OPSPILOT_INGEST_RATE_LIMIT_REFILL_TOKENS=20
      - OPSPILOT_PUBLIC_URL=http://127.0.0.1:{port}
    healthcheck:
      test: ["CMD-SHELL", "curl -fsS http://127.0.0.1:8083/actuator/health >/dev/null || wget -qO- http://127.0.0.1:8083/actuator/health >/dev/null"]
      interval: 3s
      timeout: 3s
      retries: 40

  log-watcher-service:
    image: opspilot-log-watcher-service:latest
    volumes:
      - {watcher_jar}:/app/app.jar:ro
    environment:
      - JAVA_TOOL_OPTIONS=-Xms64m -Xmx192m -XX:+UseG1GC -Duser.timezone=UTC
      - KUBERNETES_ENABLED=false
      - SERVER_PORT=8084
      - AUTH_ENABLED=true
      - JWT_SECRET={jwt_secret}
    healthcheck:
      test: ["CMD-SHELL", "curl -fsS http://127.0.0.1:8084/actuator/health >/dev/null || wget -qO- http://127.0.0.1:8084/actuator/health >/dev/null"]
      interval: 3s
      timeout: 3s
      retries: 30

  frontend:
    image: opspilot-frontend:latest
    depends_on:
      core-service:
        condition: service_healthy
      observability-service:
        condition: service_healthy
      log-watcher-service:
        condition: service_healthy
    ports:
      - "127.0.0.1:{port}:80"
    volumes:
      - {nginx_conf}:/etc/nginx/conf.d/default.conf:ro
      - {frontend_dist}:/usr/share/nginx/html:ro
"""


class IsolatedOpsPilotStack:
    """Lifecycle helper for a disposable 9-service OpsPilot Compose environment."""

    def __init__(self, *, build_jars: bool = False) -> None:
        self.project_name = f"opspilot-e2e-{secrets.token_hex(4)}"
        self.port = _free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.api_base = f"{self.base_url}/api/v1"
        self.db_user = "opspilot_e2e"
        self.db_pass = secrets.token_hex(16)
        self.jwt_secret = secrets.token_hex(48)
        self.enc_key = secrets.token_hex(32)
        self.build_jars = build_jars
        self._tmpdir = Path(tempfile.mkdtemp(prefix=f"{self.project_name}-"))
        self.compose_file = self._tmpdir / "compose.yml"
        self._started = False

    def _compose(self, *args: str, check: bool = True, input_text: Optional[str] = None) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["docker", "compose", "-p", self.project_name, "-f", str(self.compose_file), *args],
            check=check,
            text=True,
            input=input_text,
            capture_output=True,
        )

    def start(self) -> None:
        if self.build_jars:
            subprocess.run(
                [
                    "./mvnw",
                    "-B",
                    "--no-transfer-progress",
                    "-pl",
                    "core-service,observability-service,log-watcher-service",
                    "-am",
                    "package",
                    "-DskipTests",
                ],
                cwd=BACKEND_DIR,
                check=True,
            )

        prom_samples = self._tmpdir / "telemetry.openmetrics"
        prom_samples.write_text(_openmetrics_telemetry(), encoding="utf-8")

        frontend_dist = FRONTEND_DIR / "dist"
        if not (frontend_dist / "index.html").is_file():
            raise FileNotFoundError("Missing frontend/dist/index.html. Run `cd frontend && npm run build` first.")

        yaml_text = _build_compose_yaml(
            port=self.port,
            db_user=self.db_user,
            db_pass=self.db_pass,
            jwt_secret=self.jwt_secret,
            enc_key=self.enc_key,
            core_jar=_latest_jar("core-service"),
            obs_jar=_latest_jar("observability-service"),
            watcher_jar=_latest_jar("log-watcher-service"),
            nginx_conf=FRONTEND_DIR / "nginx.conf",
            frontend_dist=frontend_dist,
            blackbox_yml=ROOT / "blackbox.yml",
            loki_yml=ROOT / "loki-config.yml",
            prom_samples=prom_samples,
            ai_dir=AI_SERVICE_DIR,
        )
        self.compose_file.write_text(yaml_text, encoding="utf-8")

        self._started = True
        try:
            res = self._compose("up", "-d", "--no-build", check=False)
            if res.returncode != 0:
                raise RuntimeError(f"Isolated compose up failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")
            self._wait_healthy()
        except Exception:
            self.stop()
            raise

    def _wait_healthy(self) -> None:
        _wait_for(
            "gateway HTML",
            lambda: self.http_raw("GET", "/") == 200,
            timeout_s=120,
        )
        _wait_for(
            "core-service health via gateway",
            lambda: self.api_call("GET", "/auth/health")[0] == 200,
            timeout_s=90,
        )
        _wait_for(
            "ai-service ready",
            self._ai_ready_status,
            timeout_s=90,
        )

    def _ai_ready_status(self) -> bool:
        res = self._compose(
            "exec",
            "-T",
            "ai-service",
            "python",
            "-c",
            (
                "import json, urllib.request; "
                "d = json.loads(urllib.request.urlopen('http://127.0.0.1:8086/api/v1/ai/health', timeout=3).read()); "
                "raise SystemExit(0 if d.get('ready') is True else 1)"
            ),
            check=False,
        )
        return res.returncode == 0

    def stop_ai(self) -> None:
        self._compose("stop", "ai-service")

    def start_ai(self) -> None:
        self._compose("start", "ai-service")
        _wait_for("ai-service recovery", self._ai_ready_status, timeout_s=90)

    def sql(self, statement: str) -> str:
        res = self._compose(
            "exec",
            "-T",
            "postgres",
            "psql",
            "-U",
            self.db_user,
            "-d",
            "opspilot_e2e",
            "-v",
            "ON_ERROR_STOP=1",
            "-qAt",
            input_text=statement,
        )
        return res.stdout.strip()

    def http_raw(self, method: str, path: str) -> int:
        req = Request(f"{self.base_url}{path}", method=method)
        try:
            with urlopen(req, timeout=10) as resp:
                return int(resp.status)
        except HTTPError as err:
            return int(err.code)

    def api_call(
        self,
        method: str,
        path: str,
        *,
        token: Optional[str] = None,
        payload: Any = None,
        headers: Optional[dict[str, str]] = None,
        timeout_s: int = 20,
    ) -> tuple[int, Any]:
        req_headers = {"Content-Type": "application/json"}
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        if headers:
            req_headers.update(headers)
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        req = Request(f"{self.api_base}{path}", data=body, headers=req_headers, method=method)
        try:
            with urlopen(req, timeout=timeout_s) as resp:
                raw = resp.read().decode("utf-8")
                return int(resp.status), _maybe_json(raw)
        except HTTPError as err:
            raw = err.read().decode("utf-8", errors="replace")
            return int(err.code), _maybe_json(raw)
        except URLError:
            raise

    def stop(self) -> None:
        if self._started:
            self._compose("down", "-v", "--remove-orphans", check=False)
            self._started = False
        shutil.rmtree(self._tmpdir, ignore_errors=True)


def _maybe_json(raw: str) -> Any:
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw
