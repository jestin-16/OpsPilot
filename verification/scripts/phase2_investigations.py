"""Phase 2 acceptance check. Run with Python 3, Java 17 and a local Docker daemon."""
from contextlib import ExitStack
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parents[1] / "backend"
SOURCE = "00000000-0000-4000-8000-000000000001"


def docker(*args, stdin=None):
    return subprocess.check_output(["docker", *args], text=True, input=stdin).strip()


def container(stack, port, *args):
    cid = docker("run", "--rm", "-d", "-p", f"127.0.0.1::{port}", *args)
    stack.callback(subprocess.run, ["docker", "rm", "-f", "-v", cid], stdout=subprocess.DEVNULL)
    return cid, docker("port", cid, str(port)).split(":")[-1]


def wait_for(label, check, seconds=60):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(1)
    raise TimeoutError(label)


def telemetry():
    # A stable baseline followed by sustained memory pressure. The scheduled
    # anomaly detector needs an hour of history, so import timestamped samples.
    end = int(time.time()) // 60 * 60
    labels = f'project="1",environment="Production",source="{SOURCE}"'
    for name, normal, recent in [
        ("node_memory_MemTotal_bytes", 1000, 1000),
        ("node_memory_MemAvailable_bytes", 800, 50),
        ("container_memory_usage_bytes", 200, 950),
    ]:
        for age in range(65, -1, -1):
            yield f'{name}{{{labels}}} {recent if age < 6 else normal} {end - age * 60}'
    yield "# EOF"


def start_service(stack, directory, name, env):
    jar, = (BACKEND / name / "target").glob(f"{name}-*.jar")
    log = directory / f"{name}.log"
    with log.open("w") as output:
        process = subprocess.Popen([
            shutil.which("java"), "-Xmx320m", "-XX:ActiveProcessorCount=2", "-Duser.timezone=UTC",
            f"-Duser.home={directory}", "-jar", jar, "--server.address=127.0.0.1",
            "--server.port=0", "--opspilot.alert.evaluation-ms=3000",
        ], cwd=directory, env=env, stdout=output, stderr=subprocess.STDOUT)

    def stop():
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    stack.callback(stop)

    def ready():
        if process.poll() is not None:
            raise RuntimeError(f"{name} exited")
        text = log.read_text()
        match = re.search(r"Tomcat started on port (\d+)", text)
        if match and "Started " in text:
            return f"http://127.0.0.1:{match[1]}/api/v1"

    return wait_for(name, ready, 90)


def api(base, path, token=None, payload=None, expected=200):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    body = None if payload is None else json.dumps(payload).encode()
    try:
        with urlopen(Request(base + path, data=body, headers=headers), timeout=15) as response:
            if response.status != expected:
                raise AssertionError(f"{path} returned {response.status}, expected {expected}")
            return json.load(response)
    except HTTPError as error:
        if error.code != expected:
            raise AssertionError(f"{path} returned {error.code}, expected {expected}") from error


def register(core, email):
    credentials = {"email": email, "password": "Phase2!" + secrets.token_hex(12)}
    api(core, "/auth/register", payload={**credentials, "name": "Test Engineer", "role": "Developer"}, expected=201)
    return api(core, "/auth/login", payload=credentials)["token"]


def verify(stack, directory):
    password = secrets.token_hex(24)
    db, pg_port = container(stack, 5432, "--tmpfs", "/var/lib/postgresql/data",
                            "-e", "POSTGRES_PASSWORD=" + password, "postgres:15-alpine")
    prom, prom_port = container(stack, 9090, "--tmpfs", "/prometheus:mode=1777",
                               "--entrypoint", "/bin/sh", "prom/prometheus:v3.14.0", "-ec", """
        while [ ! -f /tmp/ready ]; do sleep 1; done
        promtool tsdb create-blocks-from openmetrics /tmp/samples /prometheus
        echo 'scrape_configs: []' >/tmp/check.yml
        exec prometheus --config.file=/tmp/check.yml --storage.tsdb.path=/prometheus
    """)
    docker("exec", "-i", prom, "sh", "-ec", "cat >/tmp/samples && touch /tmp/ready",
           stdin="\n".join(telemetry()) + "\n")

    def sql(statement):
        return docker("exec", "-i", db, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1",
                      "-qAt", stdin=statement)

    env = {
        "SPRING_DATASOURCE_URL": f"jdbc:postgresql://127.0.0.1:{pg_port}/postgres",
        "SPRING_DATASOURCE_USERNAME": "postgres", "SPRING_DATASOURCE_PASSWORD": password,
        "JWT_SECRET": secrets.token_hex(48), "OPSPILOT_ENCRYPTION_KEY": secrets.token_hex(32),
        "KUBERNETES_ENABLED": "false", "LOKI_ENABLED": "false", "PROMETHEUS_ENABLED": "true",
        "PROMETHEUS_URL": f"http://127.0.0.1:{prom_port}", "OPSPILOT_AI_SERVICE_URL": "http://127.0.0.1:1",
    }
    core = start_service(stack, directory, "core-service", env)
    assert sql("SELECT count(*) FROM flyway_schema_history WHERE success AND version::int BETWEEN 1 AND 27") == "27"
    print("PostgreSQL migrations V1–V27 passed")
    owner = register(core, "phase2@example.com")
    outsider = register(core, "other@example.com")
    sql((HERE / "phase2-telemetry.sql").read_text())
    assert sql("SELECT id FROM projects WHERE slug='phase2-checkout'") == "1"
    sql(f"""INSERT INTO docker_log_sources (id, project_id, name, environment, token_hash, token_prefix)
            VALUES ('{SOURCE}', 1, 'checkout', 'Production', 'test-only', 'test');
            UPDATE alert_rules SET threshold=900 WHERE event_type='HIGH_MEMORY';""")
    incident = api(core, "/incidents", owner, {
        "projectId": 1, "title": "Checkout failed", "severity": "HIGH", "affectedService": "checkout",
    })["id"]
    # Reject the first inbox write. The claim, incident and delivery must all roll back.
    sql("ALTER TABLE notifications ADD CONSTRAINT fail_once CHECK (type <> 'SYSTEM_ALERT')")
    obs = start_service(stack, directory, "observability-service", env)
    reports = f"/incidents/{incident}/investigations"
    history = wait_for("first automatic investigation", lambda: api(core, reports, owner))
    assert len(history) == 1, history
    report = history[0]
    evidence = "\n".join(report["evidence"])
    print(report["finding"], evidence, sep="\n")
    assert "rose sharply" in report["finding"]
    for fragment in ("5 errors in final 5 min vs 1 in preceding 25 min", "Project release #",
                     "commit abc1234", "PR #23", "Project memory mean", "95.0% in final 5 min"):
        assert fragment in evidence, fragment
    assert "NullPointerException" not in evidence
    api(core, reports, outsider, expected=403)
    api(core, reports, outsider, {}, expected=403)
    manual = api(core, reports, owner, {})
    assert manual["evidence"] == report["evidence"]
    saved = api(core, reports, owner)
    assert saved == [manual, report], saved
    print("Scoped automatic report, access control and manual refresh passed")

    def notices():
        return api(obs, "/notifications", owner)

    assert sum(n["type"] == "INCIDENT_OPENED" and n["incidentId"] == incident for n in notices()) == 1
    timeline = "/projects/1/timeline"
    api(core, timeline, outsider, expected=403)
    rows = api(core, timeline + "?service=checkout", owner)["entries"]
    assert len(rows) == 7 and all(row["service"] == "checkout" for row in rows), rows
    assert not any("Distractor" in row["text"] for row in rows)
    print("Notification link and filtered timeline passed")
    wait_for("rolled-back alert delivery", lambda: sql("""
        SELECT id FROM alerts WHERE correlation_pending AND incident_id IS NULL
        AND correlation_failed_at IS NOT NULL AND event_type='HIGH_MEMORY'
    """))
    assert sql("SELECT count(*) FROM incidents WHERE title LIKE 'Alert: HIGH_MEMORY%'") == "0"
    sql("ALTER TABLE notifications DROP CONSTRAINT fail_once")
    print("Failed delivery rolled back. Checking automatic retry")
    anomaly = wait_for("metric anomaly notification", lambda: next(
        (n for n in notices() if n["type"] == "METRIC_ANOMALY" and n["projectId"] == 1), None))
    assert anomaly["incidentId"] and anomaly["incidentId"] != incident
    anomaly_reports = wait_for("anomaly investigation", lambda: api(
        core, f"/incidents/{anomaly['incidentId']}/investigations", owner))
    assert "Project memory mean" in str(anomaly_reports)
    assert api(core, reports, owner) == saved
    print("Prometheus anomaly, linked investigation and repeat polling passed")
    rows = api(core, timeline, owner)["entries"]
    assert {"Release", "Commit", "Merge", "Incident", "Error", "Alert"} <= {row["kind"] for row in rows}, rows
    assert any(row["kind"] == "Alert" and "HIGH_MEMORY" in row["text"] for row in rows)
    wait_for("alert retry", lambda: sql("SELECT incident_id FROM alerts WHERE NOT correlation_pending"))
    alerts = api(core, "/alerts", owner)
    assert len(alerts) == 1 and alerts[0]["eventType"] == "HIGH_MEMORY", alerts
    linked = alerts[0]["incidentId"]
    assert linked and linked not in (incident, anomaly["incidentId"])
    alert_notices = [n for n in notices() if n.get("incidentId") == linked]
    assert len(alert_notices) == 1 and alert_notices[0]["sourceType"] == "PROMETHEUS", alert_notices
    assert not any(n.get("projectId") == 1 for n in api(obs, "/notifications", outsider))
    linked_reports = wait_for("alert investigation", lambda: api(core, f"/incidents/{linked}/investigations", owner))
    assert len(linked_reports) == 1 and "Other alert" in linked_reports[0]["evidence"], linked_reports
    risk = api(core, "/projects/1/deployments/risk?environment=Production", owner)
    assert risk["level"] == "High" and risk["failed"] == 1 and risk["alerts"] == 1, risk
    assert risk["utilization"]["memory"] == 95, risk
    print("Memory alert, incident link, inbox isolation, timeline and deployment risk passed")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization to enforce all assertions")
    subprocess.run(["./mvnw", "-B", "--no-transfer-progress", "-pl", "core-service,observability-service",
                    "-am", "package", "-DskipTests"], cwd=BACKEND, check=True)
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
        try:
            verify(stack, Path(tmp))
        except Exception:
            for logfile in Path(tmp).glob("*.log"):
                print(logfile.name, logfile.read_text()[-3500:])
            raise
