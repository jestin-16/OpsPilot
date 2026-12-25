#!/usr/bin/env python3
"""
OpsPilot AIOps Multi-Feature Dataset Generator
Generates diverse, deduplicated, domain-specific incident telemetry and
remediation pairs covering ALL 22 OpsPilot platform feature classes, plus
hard-negative NORMAL_TELEMETRY examples to prevent keyword-shortcut false positives.
"""

import json
import os
import random
import re
from collections import Counter
from typing import Dict, Any, List, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA_DIR = os.path.join(BASE_DIR, "data")
SEED = 42

SERVICES = [
    "core-service", "observability-service", "log-watcher", "payment-gateway",
    "order-service", "billing-api", "auth-service", "inventory-service",
    "notification-worker", "analytics-worker", "edge-proxy", "api-gateway",
    "catalog-service", "checkout-service", "identity-api", "webhook-dispatcher",
    "metrics-ingestor", "search-indexer", "user-profile", "reporting-job",
    "queue-consumer", "scheduler-svc", "media-worker", "config-loader",
]

NAMESPACES = ["prod", "staging", "payments", "platform", "opspilot", "core", "edge", "monitoring", "default", "data"]
ENVIRONMENTS = ["production", "staging", "canary", "eu-west-1", "us-east-1", "ap-south-1"]
BRANCHES = ["main", "develop", "release/v2.4", "feature/auth-fix", "fix/hikari-pool", "chore/deps-bump", "hotfix/probe-tls"]
WORKFLOWS = ["CI Build & Test", "Docker Release", "Deploy Production", "PR Checks", "Security Scan", "Frontend Vitest"]
DB_NAMES = ["opspilot", "orders_db", "billing", "users", "inventory", "analytics", "ledger"]
HOSTS = ["db.prod.internal", "redis.cache.svc.cluster.local", "api.opspilot.local", "auth.internal", "kafka-0.broker.svc", "payments.example.com", "edge.jestin16.dev"]
FILES = [
    "application.yml", "application-prod.yml", "docker-compose.yml", "Dockerfile",
    "nginx.conf", ".env.production", "config.json", "secrets.properties",
    "k8s/deployment.yaml", "package.json", "pom.xml", "src/App.tsx",
    "src/components/Dashboard.test.tsx", "backend/core-service/src/main/java/App.java",
]
AWS_SERVICES = ["Amazon EC2", "Amazon RDS", "Amazon EKS", "AWS Lambda", "Amazon S3", "NAT Gateway", "Amazon EBS", "Elastic Load Balancing", "ElastiCache"]
IMAGES = [
    "ghcr.io/opspilot/core-service:v2.4.1", "docker.io/library/postgres:16-alpine",
    "123456789012.dkr.ecr.us-east-1.amazonaws.com/billing-api:latest",
    "quay.io/prometheus/node-exporter:v1.8.2", "opspilot/frontend:sha-8f12ab",
]
ENDPOINTS = [
    "https://api.example.com/health", "https://opspilot.jestin16.dev/api/v1/health",
    "https://payments.internal/readyz", "https://auth.prod.local/.well-known/openid-configuration",
    "https://checkout.shop.io/status", "https://metrics.internal:9090/-/healthy",
]
METRICS = ["node_cpu_seconds_total", "container_memory_working_set_bytes", "http_request_duration_seconds", "http_requests_error_rate", "jvm_memory_used_bytes", "pg_stat_activity_count"]
LEVEL_ERR = ["ERROR", "FATAL", "CRITICAL", "SEVERE", "ERR"]
LEVEL_WARN = ["WARN", "WARNING"]
LEVEL_INFO = ["INFO", "DEBUG", "NOTICE"]

# Helper formatters for diverse phrasing
def _ctx(rng: random.Random, service: str = None) -> Dict[str, Any]:
    svc = service or rng.choice(SERVICES)
    ns = rng.choice(NAMESPACES)
    env = rng.choice(ENVIRONMENTS)
    ver = f"v{rng.randint(1, 4)}.{rng.randint(0, 12)}.{rng.randint(0, 25)}"
    pod_suffix = f"{rng.randint(10000, 99999):x}-{''.join(rng.choices('abcdfghjklmnpqrstvwxyz0123456789', k=5))}"
    ip = f"{rng.choice([10, 172, 192])}.{rng.randint(0, 255)}.{rng.randint(0, 255)}.{rng.randint(1, 254)}"
    port = rng.choice([80, 443, 3000, 5432, 6379, 8080, 8082, 8086, 8443, 9090, 9092, 9115])
    ms = rng.choice([500, 1200, 2500, 5000, 10000, 15000, 30000, 30005, 45000, 60000])
    pct = rng.choice([82, 87, 91, 94, 96, 98, 99])
    mem = rng.choice(["256Mi", "512Mi", "768Mi", "1Gi", "1.5Gi", "2Gi", "4Gi"])
    inc_mem = "2Gi" if mem in ("256Mi", "512Mi", "768Mi", "1Gi") else ("4Gi" if mem in ("1.5Gi", "2Gi") else "8Gi")
    return {
        "service": svc,
        "ns": ns,
        "pod": f"{svc}-{pod_suffix}",
        "env": env,
        "version": ver,
        "commit": f"{rng.getrandbits(32):08x}",
        "branch": rng.choice(BRANCHES),
        "workflow": rng.choice(WORKFLOWS),
        "db": rng.choice(DB_NAMES),
        "host": rng.choice(HOSTS),
        "ip": ip,
        "port": port,
        "ms": ms,
        "pct": pct,
        "mem": mem,
        "increased_limit": inc_mem,
        "file": rng.choice(FILES),
        "image": rng.choice(IMAGES),
        "endpoint": rng.choice(ENDPOINTS),
        "aws_service": rng.choice(AWS_SERVICES),
        "metric": rng.choice(METRICS),
        "pid": rng.randint(100, 65000),
        "pool_size": rng.choice([10, 15, 20, 30, 50]),
        "mig_ver": rng.randint(1, 45),
        "checksum_a": rng.randint(-999999999, 999999999),
        "checksum_b": rng.randint(-999999999, 999999999),
        "ts_code": rng.choice(["TS2322", "TS2339", "TS2345", "TS2307", "TS2551", "TS7006", "TS18048"]),
        "http_err": rng.choice([500, 502, 503, 504, 429, 404]),
        "http_auth": rng.choice([401, 403]),
        "usd": rng.choice([412, 680, 1240, 2890, 4150, 7620]),
        "usd_base": rng.choice([120, 210, 340, 620, 890]),
        "slo_pct": rng.choice(["99.90", "99.95", "99.50", "99.99"]),
        "obs_pct": rng.choice(["98.42", "97.10", "99.12", "95.80", "99.61"]),
        "burn": rng.choice(["3.4", "6.2", "11.5", "14.4", "18.9", "2.8"]),
        "user": rng.choice(["opspilot", "app_user", "readonly", "deploy-bot", "postgres", "admin", "svc_billing"]),
        "bean": rng.choice(["stripeClient", "dataSource", "redisConnectionFactory", "kafkaProducer", "jwtDecoder", "s3Client"]),
        "pkg": rng.choice(["react@19", "vite@6", "@types/node", "spring-boot-starter-data-jpa", "onnxruntime", "pydantic>=2.6", "axios"]),
        "field": rng.choice(["spring.datasource.url", "server.port", "opspilot.alert.threshold", "JWT_SECRET", "DATABASE_URL", "REDIS_HOST"]),
        "req_id": f"{rng.getrandbits(48):012x}",
        "count": rng.randint(2, 48),
        "kb": rng.randint(524288, 8388608),
        "rel_id": rng.randint(12000, 99999),
    }


# 22-class comprehensive OpsPilot feature taxonomy
DOMAIN_SPECS: List[Dict[str, Any]] = [
    {
        "category": "SPRING_BOOT_HIKARICP",
        "severity": "HIGH",
        "templates": [
            "HikariPool-{count} - Connection is not available, request timed out after {ms}ms.",
            "SQLTransientConnectionException: {service}-pool - Connection is not available, request timed out after {ms}ms (total={pool_size}, active={pool_size}, idle=0)",
            "org.postgresql.util.PSQLException: FATAL: remaining connection slots are reserved for non-replication superuser connections",
            "org.hibernate.exception.JDBCConnectionException: Unable to acquire JDBC Connection for database {db}",
            "CannotGetJdbcConnectionException: Failed to obtain JDBC Connection; nested exception is pool exhausted after {ms}ms",
            "HikariCP connection pool exhausted in {service} ({env}): {count} threads waiting for connection lease",
            "could not obtain JDBC connection; database connection pool saturated (maxPoolSize={pool_size})",
            "HikariPool-1 - Failed to initialize pool: FATAL: too many clients already on {host}:{port}",
            "ERROR [{service}] db-pool acquisition timeout: all {pool_size} pooled connections busy in {db}",
            "WARN/ERROR HikariDataSource leak detection triggered: Connection leak detected on {service} held for {ms}ms",
            "pq: sorry, too many clients already (active={pool_size}, db={db})",
            "Pool exhaustion detected in JPA transaction manager for {service}: waiting queue depth {count}",
            "Database pool starvation: acquire connection waited {ms}ms exceeding connectionTimeout",
            "pgbouncer: client_login_timeout (server down or max_client_conn exhausted on {db})",
        ],
        "root_cause": "Database connection pool exhaustion in {service} ({version}): all pooled connections were saturated or leaked by slow transactions.",
        "summary": "Release {version} of {service} exhausted its JDBC/HikariCP pool (max={pool_size}), forcing incoming requests to time out waiting for database leases.",
        "remediation": [
            "Raise pool capacity safely via `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE={pool_size}` and verify PostgreSQL `max_connections` headroom.",
            "Inspect long-running sessions with `SELECT pid, now() - xact_start AS duration, state, query FROM pg_stat_activity WHERE state != 'idle';`.",
            "Audit unclosed connections or external HTTP calls inside `@Transactional` blocks and roll back {service} if leaks continue.",
        ],
    },
    {
        "category": "SPRING_BOOT_FLYWAY_MISMATCH",
        "severity": "HIGH",
        "templates": [
            "org.flywaydb.core.api.exception.FlywayValidateException: Validate failed: Migration checksum mismatch for migration version {mig_ver}",
            "FlywayException: Validate failed: Detected failed migration to version {mig_ver} (add index)",
            "Applied to database : {checksum_a}, Resolved locally : {checksum_b} in V{mig_ver}__schema.sql",
            "Flyway failed to initialize database schema for {service}: schema validation failed",
            "Detected applied migration not resolved locally: {mig_ver}. If you removed this migration intentionally, run repair",
            "Liquibase ValidationFailedException: changeset db/changelog/V{mig_ver}.xml checksum mismatch",
            "ERROR [{service}] FlywayValidateException: Migration description mismatch for migration version {mig_ver}",
            "flyway_schema_history mismatch on {db}: migration V{mig_ver} altered after deployment",
            "Schema-validation failed during startup of {service}: missing column in table orders (expected migration V{mig_ver})",
            "org.flywaydb.core.internal.command.DbValidate: Found more than one migration with version {mig_ver}",
            "Database migration lock could not be acquired on {db} by {service}: stale flyway lock",
            "FlywaySqlException: Migration V{mig_ver}__update.sql failed with SQLState 42P07 relation already exists",
        ],
        "root_cause": "Flyway/schema migration validation failed in {service} ({version}): an applied migration script checksum or history state diverged.",
        "summary": "Startup of {service} halted during database migration validation because migration V{mig_ver} on {db} does not match the resolved artifact.",
        "remediation": [
            "Run `./mvnw flyway:repair` or inspect `flyway_schema_history` to resolve the mismatched migration checksum safely.",
            "Revert edits to already-applied migration scripts and add a new incremental migration file instead.",
            "Restart {service} once database schema history and application migrations match.",
        ],
    },
    {
        "category": "KUBERNETES_OOM_KILLED",
        "severity": "HIGH",
        "templates": [
            "Pod [{pod}] terminated with ExitCode 137 (OOMKilled)",
            "cgroup out of memory: Killed process {pid} (java) total-vm:{kb}kB, anon-rss:1048576kB, file-rss:0kB",
            "oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),task=python,pid={pid},uid=1000",
            "java.lang.OutOfMemoryError: Java heap space in {service} worker thread",
            "java.lang.OutOfMemoryError: GC overhead limit exceeded while processing batch in {service}",
            "java.lang.OutOfMemoryError: Metaspace exhausted in {service} ({version})",
            "Container {service} in namespace {ns} killed by OOM killer (memory limit {mem}, exit code 137)",
            "Last State: Terminated, Reason: OOMKilled, Exit Code: 137 on pod {pod}",
            "FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory in {service}",
            "Memory cgroup out of memory: Killed process {pid} (node) score 999 or sacrifice child",
            "kernel: Out of memory: Killed process {pid} ({service}) total-vm:{kb}kB",
            "runtime: out of memory: cannot allocate {kb}-byte block in {service}",
            "kubelet event BackOff OOMKilled: container exceeded memory cgroup limit {mem}",
            "python MemoryError: Unable to allocate array in {service} pod {pod}",
        ],
        "root_cause": "Container or runtime heap exhausted its memory limit ({mem}) in {service}, causing Linux OOMKiller SIGKILL (ExitCode 137) or OutOfMemoryError.",
        "summary": "Pod {pod} in namespace {ns} exceeded memory boundaries during workload execution in {service} ({version}).",
        "remediation": [
            "Increase Kubernetes memory limits in the deployment spec to `resources.limits.memory: {increased_limit}`.",
            "Set container-aware runtime limits such as `-XX:+UseContainerSupport -XX:MaxRAMPercentage=75.0` or Node `--max-old-space-size`.",
            "Capture a heap dump or memory profile on {service} to eliminate unbounded buffers or leaks.",
        ],
    },
    {
        "category": "KUBERNETES_CRASHLOOP_BACKOFF",
        "severity": "HIGH",
        "templates": [
            "Back-off restarting failed container {service} in pod {pod} namespace {ns}",
            "Pod {pod} entered CrashLoopBackOff after {count} restarts",
            "org.springframework.beans.factory.NoSuchBeanDefinitionException: No qualifying bean of type '{bean}' available",
            "org.springframework.beans.factory.BeanCreationException: Error creating bean with name '{bean}' defined in class path resource",
            "Application run failed due to BeanCreationException in {service}",
            "Readiness probe failed: HTTP probe failed with statuscode: {http_err} on pod {pod}",
            "Liveness probe failed: Get \"http://{ip}:{port}/healthz\": context deadline exceeded",
            "Startup probe failed: dial tcp {ip}:{port}: connect: connection refused on {pod}",
            "ImagePullBackOff: Back-off pulling image \"{image}\" for pod {pod}",
            "ErrImagePull: Failed to pull image \"{image}\": rpc error: code = Unknown desc = manifest not found",
            "CreateContainerConfigError: secret \"{service}-secrets\" not found in namespace {ns}",
            "FailedScheduling: 0/4 nodes are available: {count} Insufficient cpu, {count} Insufficient memory for {pod}",
            "Pod {pod} evicted: The node was low on resource: ephemeral-storage",
            "Warning Unhealthy kubelet {pod}: Container {service} restarted {count} times",
            "CrashLoopBackOff: container {service} terminated with ExitCode 1 during bootstrap",
        ],
        "root_cause": "Kubernetes workload failure in {service}: pod {pod} is failing startup, probe checks, image pull, or scheduling in namespace {ns}.",
        "summary": "Pod {pod} could not reach a stable Ready state due to CrashLoopBackOff, failed health probes, missing secrets, or image pull errors.",
        "remediation": [
            "Inspect previous container stderr and pod events with `kubectl logs {pod} -n {ns} --previous` and `kubectl describe pod {pod} -n {ns}`.",
            "Verify mounted ConfigMaps/Secrets, image tags, and registry pull secrets (`imagePullSecrets`).",
            "Check readiness/liveness probe thresholds and roll back {service} if release {version} introduced a startup regression.",
        ],
    },
    {
        "category": "NGINX_UPSTREAM_REFUSED",
        "severity": "HIGH",
        "templates": [
            "[error] {pid}#{count}: *{rel_id} connect() failed (111: Connection refused) while connecting to upstream, upstream: \"http://{ip}:{port}/api/v1/health\"",
            "upstream prematurely closed connection while reading response header from upstream http://{ip}:{port}",
            "502 Bad Gateway returned to client for request POST /api/v1/orders upstream {service}",
            "504 Gateway Time-out: upstream timed out (110: Connection timed out) while reading response header from {service}",
            "no live upstreams while connecting to upstream, client: {ip}, server: {host}",
            "envoy upstream_reset_before_response_started connection_failure for cluster {service}",
            "ingress-nginx: Service \"{ns}/{service}\" does not have any active Endpoint",
            "HTTP 503 Service Temporarily Unavailable from edge proxy routing to {service}:{port}",
            "upstream server temporarily disabled while connecting to upstream http://{service}:{port}",
            "nginx: [emerg] host not found in upstream \"{service}:{port}\" in /etc/nginx/nginx.conf",
            "traefik: bad gateway 502 dialing backend server {ip}:{port} for router {service}",
            "haproxy: Server {service}/{pod} is DOWN, reason: Layer4 connection problem, info: Connection refused",
        ],
        "root_cause": "Edge proxy / ingress could not reach healthy upstream sockets for {service} (502/503/504 or connection refused 111).",
        "summary": "Ingress traffic reached the gateway, but upstream instances of {service} on port {port} refused connections or closed prematurely.",
        "remediation": [
            "Confirm upstream container/pod readiness with `kubectl get endpoints {service} -n {ns}` or `docker compose ps {service}`.",
            "Enable dynamic DNS re-resolution in Nginx (`resolver 127.0.0.11 valid=10s ipv6=off;`) to avoid stale container IPs.",
            "Tune readiness probe delays and `proxy_read_timeout` before draining active upstreams during rollout.",
        ],
    },
    {
        "category": "NODEJS_UNHANDLED_REJECTION",
        "severity": "MEDIUM",
        "templates": [
            "UnhandledPromiseRejection: Error: connect ECONNREFUSED {ip}:{port}",
            "Unhandled promise rejection in Express middleware: ECONNRESET calling {host}",
            "TypeError: Cannot read properties of undefined (reading 'id') at async handleOrder ({service})",
            "TypeError: Cannot destructure property 'user' of 'req.body' as it is undefined in {service}",
            "UnhandledRejection in Node worker: TypeError cannot read properties of null",
            "SyntaxError: Unexpected token '<' in JSON at position 0 during async fetch in {service}",
            "ReferenceError: processConfig is not defined at Server.<anonymous> (/app/server.js:{count}:12)",
            "UnhandledPromiseRejectionWarning: Unhandled promise rejection. This error originated either by throwing inside of an async function",
            "at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1494:16) ETIMEDOUT",
            "node:internal/process/promises:289 triggerUncaughtException(err, true /* fromPromise */)",
            "RangeError: Maximum call stack size exceeded in async worker {service}",
            "Error [ERR_HTTP_HEADERS_SENT]: Cannot set headers after they are sent to the client in {service}",
            "unhandledRejection: MongoServerSelectionError: connection timed out in {service}",
            "Process exited with status code 1 due to uncaughtException in Node.js event loop",
            "AxiosError: Request failed with status code {http_err} (unhandled in promise chain)",
        ],
        "root_cause": "Uncaught exception or unhandled promise rejection crashed or faulted an async handler in {service} (Node.js runtime).",
        "summary": "Asynchronous code in {service} ({version}) rejected without a catch handler or dereferenced undefined runtime data.",
        "remediation": [
            "Add `try/catch` guards and Express/Fastify error middleware around failing async routes and socket calls.",
            "Register `process.on('unhandledRejection', ...)` with structured logging and graceful shutdown handling.",
            "Configure retry/backoff and timeout options on downstream HTTP/Redis/DB clients.",
        ],
    },
    {
        "category": "POSTGRESQL_DEADLOCK",
        "severity": "HIGH",
        "templates": [
            "org.postgresql.util.PSQLException: ERROR: deadlock detected",
            "pq: deadlock detected while updating orders row in relation {rel_id}",
            "Detail: Process {pid} waits for ExclusiveLock on tuple ({count}, 19) of relation {rel_id}; blocked by process 18502",
            "ERROR: could not serialize access due to concurrent update on table {db}",
            "ERROR: canceling statement due to lock timeout on relation {rel_id} in {service}",
            "ShareLock contention: Process {pid} waits for ShareLock on transaction {rel_id}",
            "deadlock detected: concurrent transactions acquired row locks in opposing order on {db}",
            "CannotAcquireLockException: could not execute statement; SQL state 40P01 deadlock detected",
            "mysql Error 1213 (40001): Deadlock found when trying to get lock; try restarting transaction",
            "Transaction rollback initiated due to concurrent lock conflict in {service} ({db})",
            "psycopg2.errors.DeadlockDetected: deadlock detected on table inventory_items",
            "Lock wait timeout exceeded; try restarting transaction on {service}",
        ],
        "root_cause": "Database transaction deadlock or lock-order inversion detected on {db} in {service}.",
        "summary": "Concurrent transactions in {service} attempted to lock overlapping rows in conflicting order, triggering automatic deadlock abort.",
        "remediation": [
            "Enforce deterministic lock ordering across multi-row updates (e.g., `ORDER BY id ASC FOR UPDATE`).",
            "Shorten `@Transactional` scope by moving network/external calls outside database transactions.",
            "Add bounded exponential-backoff retry on `40P01` / `CannotAcquireLockException` errors.",
        ],
    },
    {
        "category": "AUTHENTICATION_FAILURE",
        "severity": "MEDIUM",
        "templates": [
            "io.jsonwebtoken.ExpiredJwtException: JWT expired at 2026-12-21T00:00:00Z for client {user}",
            "JWT signature validation failed: invalid signature on bearer token in {service}",
            "FATAL: password authentication failed for user \"{user}\" from {ip}",
            "401 Unauthorized: invalid API credentials for webhook endpoint in {service}",
            "403 Forbidden: permission denied accessing restricted project resource in {service}",
            "OAuth2 token exchange failed: invalid_client or revoked client secret on {service}",
            "Invalid credentials supplied during login attempt for user {user} ({ip})",
            "Authentication failed: PAM authentication error for sshd user {user} from {ip}",
            "Spring Security AccessDeniedException: Access is denied for endpoint /api/v1/admin",
            "InvalidSignatureException: The request signature we calculated does not match the AWS key provided",
            "UnauthorizedException: Missing or malformed Authorization Bearer header in {service}",
            "CSRF token validation failed for POST request from {ip}",
            "TokenExpiredError: jwt expired in {service} middleware",
            "RBAC forbidden: user {user} cannot list pods in namespace {ns}",
            "error: api key revoked or expired for integration webhook in {service}",
        ],
        "root_cause": "Authentication or authorization check rejected credentials, tokens, or RBAC scopes in {service}.",
        "summary": "Requests or service integrations presented expired JWTs, invalid passwords/API keys, or lacked required permissions in {service}.",
        "remediation": [
            "Verify JWT signing secrets, clock skew, and token expiration/refresh configuration across {service} and auth-service.",
            "Rotate expired API keys, database passwords, or OAuth client secrets in deployment secrets.",
            "Confirm RBAC roles/project scopes match the calling principal and inspect audit logs for brute-force spikes.",
        ],
    },
    {
        "category": "SERVICE_CRASH",
        "severity": "HIGH",
        "templates": [
            "kernel: process {service}[{pid}] segfault at 0000000000000010 ip 00007f9a error 4 in libc.so.6",
            "FATAL runtime abort: SIGSEGV core dumped in worker thread ({service})",
            "Process terminated abruptly with signal SIGABRT (core dumped) during request handling",
            "panic: runtime error: invalid memory address or nil pointer dereference in {service}",
            "Fatal native panic: worker died unexpectedly with exit code 139 in {service}",
            "FATAL: uncaught exception in main thread, aborting process {pid}",
            "double free or corruption (!prev): Aborted (core dumped) in {service}",
            "Bus error (core dumped) signal SIGBUS received by {service}[{pid}]",
            "fatal error: stack overflow in goroutine {count} ({service})",
            "Segmentation fault (core dumped) in native extension for {service}",
            "systemd: {service}.service: Main process exited, code=dumped, status=11/SEGV",
            "Assertion failed: fatal abort triggered in C++ runtime library for {service}",
        ],
        "root_cause": "Process crashed fatally with SIGSEGV, SIGABRT, nil-pointer panic, or native runtime abort in {service}.",
        "summary": "Main worker process in {service} ({version}) terminated abnormally, causing core dump and availability drop.",
        "remediation": [
            "Inspect core dumps and crash backtraces using `coredumpctl info` or container stderr logs.",
            "Check recent native dependency upgrades, Go nil checks, or glibc/ABI compatibility mismatches.",
            "Restart {service} cleanly and roll back to the previous stable build if crashes recur.",
        ],
    },
    {
        "category": "NETWORK_CONNECTION_FAILURE",
        "severity": "HIGH",
        "templates": [
            "ERROR connect ECONNREFUSED {ip}:{port} socket hang up calling {host}",
            "java.net.ConnectException: Connection timed out (ETIMEDOUT) calling https://{host}:{port}",
            "x509: certificate has expired or is not yet valid for {host}",
            "SSLHandshakeException: PKIX path building failed unable to find valid certification path to {host}",
            "DNS resolution failed: temporary failure in name resolution for {host}",
            "lookup {host}: no such host (NXDOMAIN)",
            "dial tcp {ip}:{port}: i/o timeout reaching {host}",
            "Network is unreachable: no route to host {ip}:{port} from {service}",
            "TLS handshake failure with upstream endpoint {host}: protocol version mismatch",
            "java.net.UnknownHostException: {host} in {service}",
            "Broken pipe writing response socket to peer {ip}:{port}",
            "EHOSTUNREACH: failed to reach {host}:{port} through network policy",
            "socket.timeout: timed out waiting for TLS response from {host}",
            "Connection reset by peer while communicating with {host}:{port}",
        ],
        "root_cause": "Network connectivity, DNS lookup, or TLS/SSL handshake failed between {service} and {host}:{port}.",
        "summary": "Outbound or inter-service socket communication failed due to refused port, timeout, DNS NXDOMAIN, or expired TLS certificate.",
        "remediation": [
            "Verify DNS resolution and TCP reachability from {service} (`dig {host}`, `nc -zv {host} {port}`).",
            "Renew expired TLS certificates or update CA trust stores on client and server.",
            "Check Kubernetes NetworkPolicies, security groups, firewall rules, and service port bindings.",
        ],
    },
    {
        "category": "CONFIG_FILE_ERROR",
        "severity": "MEDIUM",
        "templates": [
            "YamlException: invalid configuration property {field} in {file}",
            "Failed to bind properties under 'opspilot.alert' to AlertConfig: missing required property {field}",
            "Cannot bind property {field}: invalid integer value 'abc' in {file}",
            "SyntaxError: malformed config JSON in /etc/opspilot/{file} at line {count}",
            "ENOENT: no such file or directory, open '/app/{file}'",
            "java.io.FileNotFoundException: /etc/opspilot/{file} (No such file or directory)",
            "ConfigParseError: duplicate key detected in {file} line {count}",
            "PlaceholderResolutionException: Could not resolve placeholder '{field}' in value",
            "ValidationError: required environment variable {field} is missing or blank in {service}",
            "nginx: [emerg] unknown directive in /etc/nginx/{file}:{count}",
            "Pydantic ValidationError: invalid schema field '{field}' loaded from {file}",
            "Invalid YAML indentation while loading {file} for {service}",
            "Environment variable parsing failed: {field} must be a valid URL",
        ],
        "root_cause": "Configuration parsing, schema validation, or required file/environment binding failed in {service} ({file}).",
        "summary": "Service {service} could not load or validate required configuration key `{field}` from `{file}`.",
        "remediation": [
            "Validate YAML/JSON/env syntax in `{file}` and verify mounted ConfigMaps and Secrets.",
            "Confirm required environment variable `{field}` is defined for environment `{env}`.",
            "Diff recent config changes against commit `{commit}` and redeploy once validated.",
        ],
    },
    {
        "category": "RESOURCE_EXHAUSTION",
        "severity": "HIGH",
        "templates": [
            "java.io.IOException: No space left on device while writing WAL segment in {service}",
            "write /var/log/{service}.log: no space left on device (ENOSPC)",
            "socket: too many open files (EMFILE, ulimit -n exhausted) on {service}",
            "Too many open files on worker node running {service} pid {pid}",
            "accept4() failed (24: Too many open files) while accepting connections",
            "open /etc/nginx/{file}: too many open files in system",
            "EMFILE: too many open files, open '{file}'",
            "CPU throttling exceeded {pct}% of CFS quota on container {service}",
            "ephemeral-storage pressure warning triggered on node running pod {pod}",
            "Disk space {pct}% full on /var/lib/postgresql/data in {service}",
            "df alert: filesystem /var/lib/data reached {pct}% capacity, disk writes degraded",
            "Inode exhaustion: 100% inodes used on volume /data for {service}",
            "Thread pool exhausted: rejected execution task queue full ({count}/500) in {service}",
            "RejectedExecutionException: Task rejected from worker thread pool on {service}",
            "Out of disk space: cannot flush Kafka log segment on {host}",
            "fd limit reached ({count}): unable to accept new TCP connections in {service}",
            "Kernel nf_conntrack: table full, dropping packet on node hosting {service}",
        ],
        "root_cause": "Compute, disk, inode, file-descriptor, or thread-pool capacity saturated in {service}.",
        "summary": "Runtime host/container resource limits hit saturation ({pct}% / ENOSPC / EMFILE) in {service} ({version}).",
        "remediation": [
            "Inspect disk, inode, and descriptor headroom (`df -h`, `df -i`, `ulimit -n`) and prune stale logs/artifacts.",
            "Raise `nofile` limits, persistent volume capacity, or worker CPU requests/HPA thresholds.",
            "Add queue backpressure and log rotation to prevent recurring exhaustion in {service}.",
        ],
    },
    {
        "category": "WARNING_ANOMALY",
        "severity": "MEDIUM",
        "templates": [
            "WARN Retry attempt {count}/5 for webhook delivery in {service} took {ms}ms",
            "WARNING Slow query detected on {db}: execution took {ms}ms exceeding warn threshold",
            "WARN Deprecated API endpoint /api/v1/legacy called {count} times by client {ip}",
            "WARN GC pause duration reached {ms}ms on {service} JVM",
            "WARNING Consumer lag increasing on topic opspilot-logs: lag={count}000 messages",
            "WARN Cache miss ratio elevated to {pct}% in Redis client for {service}",
            "WARN Upstream response latency degraded to {ms}ms for {host}",
            "WARN Certificate for {host} expires in {count} days; schedule renewal",
            "WARNING Rate limit approaching 85% quota for tenant {user} on {service}",
            "WARN Partial response returned from fallback cache while {host} recovers",
            "WARN Connection retry succeeded after {count} transient failures in {service}",
            "WARN Queue processing backlog rising above soft threshold in {service}",
        ],
        "root_cause": "Elevated non-fatal warning cluster detected in {service} telemetry signaling early service degradation.",
        "summary": "Warning telemetry for {service} indicates retries, slow queries, lag, or elevated latency that may precede an incident.",
        "remediation": [
            "Inspect correlated WARN logs for retries, slow queries, or rising consumer lag in {service}.",
            "Monitor error budget burn and p95 latency trends over the next 15 minutes.",
            "Resolve the underlying bottleneck before peak traffic turns warnings into hard failures.",
        ],
    },
    {
        "category": "GENERAL_ERROR",
        "severity": "MEDIUM",
        "templates": [
            "ERROR [{service}] Unhandled application exception processing request {req_id}",
            "java.lang.NullPointerException: Cannot invoke method on null object in {service}",
            "java.lang.IllegalStateException: Unexpected workflow state transition in {service}",
            "Traceback (most recent call last): KeyError processing payload in {service}",
            "ValueError: invalid payload format received by {service} endpoint",
            "ERROR Internal Server Error 500 handling POST /api/v1/items in {service}",
            "RuntimeException: operation failed unexpectedly during batch {count} in {service}",
            "ERROR serialization failed converting domain entity in {service}",
            "org.springframework.web.client.HttpServerErrorException: 500 Internal Server Error",
            "ERROR failed to process event {req_id}: unexpected null field",
            "SEVERE [{service}] Uncaught exception in scheduler task {req_id}",
            "ERROR unexpected response decoding JSON payload from downstream job",
        ],
        "root_cause": "Unhandled application-level exception or operational fault recorded in {service} ({version}).",
        "summary": "Service {service} emitted runtime ERROR telemetry during request or job execution.",
        "remediation": [
            "Inspect the full stack trace around request `{req_id}` in {service} logs.",
            "Correlate exception onset with recent deployments, commits, or payload schema changes.",
            "Add input validation/guard checks and roll back {version} if error rate increases.",
        ],
    },
    # --- 7 NEW FEATURE-MAPPED CLASSES COVERING ALL OPSPILOT FEATURES ---
    {
        "category": "DOCKER_RUNTIME_FAILURE",
        "severity": "HIGH",
        "templates": [
            "docker: Error response from daemon: driver failed programming external connectivity, port {port} already allocated",
            "Bind for 0.0.0.0:{port} failed: port is already allocated by container {service}",
            "failed to solve: process '/bin/sh -c npm ci' did not complete successfully: exit code: 1",
            "failed to solve: COPY failed: file not found in build context: dist/index.html",
            "executor failed running [/bin/sh -c ./mvnw package]: exit code: 1",
            "docker buildx failed: pull access denied for {image}, repository does not exist or may require docker login",
            "manifest unknown: manifest for {image} not found in registry",
            "Error response from daemon: Cannot start container {service}: oci runtime error mount volume failed",
            "Container {service} exited with code 127: executable file not found in $PATH",
            "docker compose error: container {service} is unhealthy; dependency failed to start",
            "docker: Error response from daemon: No space left on device creating overlay2 layer",
            "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
            "OCI runtime create failed: container_linux.go permission denied mounting /etc/opspilot/{file}",
            "docker pull failed: toomanyrequests: You have reached your pull rate limit",
            "Dockerfile parse error line {count}: unknown instruction in build context",
        ],
        "root_cause": "Docker daemon, image build (`Dockerfile`/`buildx`), port binding, or container runtime failed for {service}.",
        "summary": "Container build or runtime execution failed in Docker (`{image}` / port {port}), blocking {service} startup or release.",
        "remediation": [
            "Check exited/unhealthy containers with `docker ps -a` and `docker logs --tail 100 {service}`.",
            "Verify port bindings, mounted volume paths, `COPY` build-context paths, and `.dockerignore` rules.",
            "Authenticate to the registry (`docker/login-action`) and test `docker build --no-cache .` locally.",
        ],
    },
    {
        "category": "BLACKBOX_PROBE_FAILURE",
        "severity": "HIGH",
        "templates": [
            "Blackbox HTTP probe returned {http_err} for {endpoint}",
            "probe_success 0 for target {endpoint}: expected status 200 got {http_err}",
            "Blackbox SSL probe failed: certificate for {endpoint} expires in 2 days",
            "SSL certificate expiring soon: certificate for {host} expires in {count} days",
            "TLS certificate expires in 3 days on {endpoint} — renewal urgent",
            "probe_ssl_earliest_cert_expiry alert: TLS certificate expired on {endpoint}",
            "Blackbox DNS probe failed: NXDOMAIN resolving {host}",
            "Blackbox TCP probe failed dialing {host}:{port}: connection refused",
            "Synthetic browser probe timed out after {ms}ms loading {endpoint}",
            "Playwright probe assertion failed: selector #dashboard not visible on {endpoint}",
            "HTTP probe latency SLA exceeded: response time {ms}ms on {endpoint}",
            "probe_http_status_code {http_err} unexpected response body check failed for {endpoint}",
            "Blackbox ICMP probe packet loss 100% reaching {host}",
            "External endpoint availability check failed: TLS handshake EOF on {endpoint}",
            "Synthetic uptime check DOWN for {endpoint} ({count} consecutive failures)",
            "browser_probe error: net::ERR_CERT_DATE_INVALID navigating to {endpoint}",
        ],
        "root_cause": "External synthetic / Blackbox probe failed verifying availability, DNS, TLS certificate, or latency on {endpoint}.",
        "summary": "OpsPilot Blackbox or browser probe detected target failure or TLS/latency violation against {endpoint}.",
        "remediation": [
            "Verify upstream listener health and ingress routing for `{endpoint}`.",
            "Check DNS records, firewall rules, and TLS certificate expiration dates.",
            "Re-run the Blackbox/browser probe once upstream responds cleanly with HTTP 2xx within SLA.",
        ],
    },
    {
        "category": "CI_BUILD_TEST_FAILURE",
        "severity": "MEDIUM",
        "templates": [
            "FAIL src/components/Dashboard.test.tsx > renders live health (expected 200 received 500)",
            "ERROR in {file}({count},7): error {ts_code}: Type 'string' is not assignable to type 'number'",
            "npm ERR! code ERESOLVE unable to resolve dependency tree for {pkg}",
            "Non-resolvable parent POM: Could not find artifact {pkg} in central repository",
            "mvn test-compile FAILED: cannot find symbol variable in {file}",
            "Surefire: There are test failures in com.opspilot.{service}Test (Failures: {count})",
            "FAILURES! Tests run: 58, Failures: {count}, Errors: 0, Skipped: 0",
            "Tests run: {count}, Failures: 2, Errors: 1, Skipped: 0 <<< FAILURE! in {service}Test",
            "pytest FAILED tests/test_api.py::test_health - AssertionError: assert 500 == 200",
            "vitest FAIL: Test Files {count} failed | AssertionError expected true to be false",
            "jest FAIL: Expected status 201 but received 400 in integration test",
            "eslint error: unused variable in {file} line {count} (lint check failed)",
            "oxlint failed with {count} errors in frontend build gate",
            "ModuleNotFoundError: No module named '{pkg}' during pip install check",
            "ruff check failed: F401 imported but unused in {file}",
            "mypy error: Incompatible return value type in {file}:{count}",
            "vite build failed: Rollup failed to resolve import in {file}",
            "javac compilation failure in {file}: incompatible types",
            "gradle task :compileJava FAILED with {count} compilation errors",
            "pip ERROR: ResolutionImpossible: conflicting dependencies for {pkg}",
        ],
        "root_cause": "CI/CD dependency resolution, compilation, lint/typecheck, or automated test suite failed on branch `{branch}` ({file}).",
        "summary": "Build quality gate halted during `{workflow}` due to test assertions, compiler/typecheck errors, or dependency conflicts.",
        "remediation": [
            "Reproduce the failing step locally (`npx tsc --noEmit`, `npx vitest run`, `./mvnw test`, or `pytest`).",
            "Resolve the first reported compiler, type, dependency, or assertion error in `{file}`.",
            "Commit and push the verified fix to `{branch}` to re-trigger `{workflow}`.",
        ],
    },
    {
        "category": "CI_PIPELINE_GOVERNANCE_FAILURE",
        "severity": "MEDIUM",
        "templates": [
            "remote: Permission to org/repo.git denied to github-actions[bot].",
            "Resource not accessible by integration: GITHUB_TOKEN lacks packages:write scope",
            "CONFLICT (content): Merge conflict in {file}",
            "Automatic merge failed; fix conflicts and then commit the result on {branch}",
            "The job running on runner GitHub Actions has exceeded the maximum execution time of 360 minutes",
            "Job timed out and cancelled: runner exceeded maximum execution time limit on {workflow}",
            "The hosted runner lost communication with the server during workflow {workflow}",
            "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
            "GitHub Actions workflow syntax error: invalid key in .github/workflows/ci.yml line {count}",
            "bad credentials: GitHub webhook signature verification failed for {workflow}",
            "CI step timed out waiting for service container postgres health check on {branch}",
            "Jenkins pipeline aborted: agent node offline during stage Deploy on {branch}",
            "GitLab CI job failed: 403 Forbidden accessing container registry token",
            "error: failed to push some refs to origin/{branch} (non-fast-forward / branch protection)",
            "Missing required secret DEPLOY_TOKEN in GitHub Actions environment {env}",
        ],
        "root_cause": "CI/CD workflow governance, token permission, merge conflict, workflow syntax, or runner timeout halted `{workflow}` on `{branch}`.",
        "summary": "Pipeline execution stopped before application tests/builds due to GitHub/Git permissions, merge conflicts, or runner failure.",
        "remediation": [
            "Verify repository secrets and explicit `permissions:` scopes (e.g., `contents: read`, `packages: write`) in the workflow YAML.",
            "Resolve any Git merge conflicts locally (`git fetch origin && git merge origin/main`) and push cleanly.",
            "Check workflow YAML syntax and runner connectivity before re-running the failed job.",
        ],
    },
    {
        "category": "SLO_ERROR_BUDGET_BREACH",
        "severity": "HIGH",
        "templates": [
            "SLO availability breach: {service} observed {obs_pct}% vs target {slo_pct}% in {env}",
            "Fast error budget burn rate alert: {burn}x burn rate over 1h window for {service}",
            "SLO latency objective violated: p95 latency {ms}ms exceeded target 250ms on {service}",
            "Error budget exhausted for {service} ({env}): 0.0% remaining in 30d rolling window",
            "Slow burn rate warning: {burn}x error budget consumption on {service} availability SLO",
            "slo_breach_attribution: deployment {version} correlated with {obs_pct}% availability drop",
            "SLI availability degradation on {service}: 5xx error ratio breached {slo_pct}% target",
            "CRITICAL SLO burn rate page: {service} burning budget at {burn}x sustainable rate",
            "Monthly error budget depleted below 5% threshold for {service} in {env}",
            "Latency SLI p99 breach recorded on {service}: observed {ms}ms vs 500ms objective",
            "SLO compliance check failed for {service}: {count} breach windows detected",
            "Error budget freeze triggered: block non-critical releases for {service}",
        ],
        "root_cause": "Service Level Objective (SLO) breach or accelerated error-budget burn rate detected for {service} ({env}).",
        "summary": "Observed availability ({obs_pct}%) or latency ({ms}ms) violated the `{slo_pct}%` objective with `{burn}x` budget burn rate.",
        "remediation": [
            "Inspect SLO breach attribution in Live Operations to link the burn spike to recent deployments or incidents.",
            "Pause non-essential feature rollouts for {service} until error-budget burn drops below 1.0x.",
            "Mitigate the dominant 5xx or latency regression and verify recovery across the rolling SLI window.",
        ],
    },
    {
        "category": "CAPACITY_COST_ANOMALY",
        "severity": "MEDIUM",
        "templates": [
            "AWS cost anomaly detected: {aws_service} daily spend jumped to ${usd} (baseline ${usd_base})",
            "Billing budget threshold exceeded: {aws_service} reached {pct}% of monthly budget in {env}",
            "Cost spike alert: unexpected {aws_service} spend increase of +{pct}% for project {service}",
            "Right-sizing recommendation: {service} EC2/EKS node pool over-provisioned (avg CPU 7%, mem 14%)",
            "Idle resource detected: unattached {aws_service} volume incurring ${usd_base}/month in {env}",
            "NAT Gateway data transfer surge detected: ${usd} egress billed this cycle for {service}",
            "RDS instance oversized for workload: {aws_service} p95 CPU {count}% in {env}",
            "FinOps alert: orphaned load balancer and snapshot storage cost anomaly (${usd})",
            "Monthly AWS forecast ${usd} exceeds allocated project budget ${usd_base}",
            "Capacity drift: {service} requested 8 CPU / 16Gi but p95 usage is 0.4 CPU / 1.2Gi",
            "AWS Cost Explorer anomaly on account {env}: {aws_service} spike triggered alert",
            "EKS autoscaler scaling anomaly: {count} extra nodes idling in {ns} nodegroup",
        ],
        "root_cause": "Cloud spend anomaly, budget overrun, or significant resource over-provisioning detected on {aws_service} for {service}.",
        "summary": "FinOps / capacity snapshot flagged unexpected {aws_service} spend (${usd} vs ${usd_base} baseline) or idle infrastructure.",
        "remediation": [
            "Open Live Operations → Cost & Capacity to inspect the {aws_service} daily spend breakdown.",
            "Verify 7-day p95 CPU/memory utilization before applying right-sizing reductions to {service}.",
            "Prune idle volumes, snapshots, or runaway egress workloads and set stricter budget alerts.",
        ],
    },
    {
        "category": "METRIC_ANOMALY_SPIKE",
        "severity": "HIGH",
        "templates": [
            "node CPU usage reached {pct}% exceeding threshold 90% on {service}",
            "ALERT HIGH_CPU: {metric} sustained at {pct}% for 5m in {service} ({env})",
            "ALERT HIGH_MEMORY: container memory saturation at {pct}% on {pod}",
            "Prometheus alert firing: anomalous error rate spike z-score 4.8 on {service}",
            "Metric anomaly detected: {metric} jumped {count}x above EWMA baseline in {service}",
            "Alert correlation storm: {count} correlated metric alerts grouped into incident on {service}",
            "http_requests_error_rate spiked from 0.2% to {pct}% following deployment {version}",
            "p99 request latency anomaly on {service}: jumped from 120ms to {ms}ms",
            "Saturation alert: load average 18.4 exceeds vCPU count on node hosting {service}",
            "Abnormal traffic drop detected: request throughput fell {pct}% on {service}",
            "Memory working set rising monotonically on {pod}: {pct}% of limit over 30m",
            "EWMA detector flagged outlier spike on {metric} for project {service}",
        ],
        "root_cause": "Prometheus / anomaly detector flagged a statistically significant CPU, memory, latency, or error-rate spike on {service}.",
        "summary": "Metric `{metric}` breached threshold ({pct}% / {ms}ms) compared to historical baseline for {service} ({env}).",
        "remediation": [
            "Inspect live Prometheus panels and correlated alerts for {service} around the anomaly onset timestamp.",
            "Compare against recent deployments or traffic surges and scale replicas/HPA if load-driven.",
            "Check downstream DB/cache latency and container limits to resolve saturation.",
        ],
    },
]

# Hard negatives: healthy/benign operational logs that intentionally contain trigger words
HARD_NEGATIVE_NORMAL_TEMPLATES = [
    "INFO HikariPool-{count} - Start completed in {ms}ms (maxPoolSize={pool_size})",
    "INFO Configured OOM killer score adj to 0 for healthy worker {service}",
    "INFO HTTP timeout set to {ms}ms for upstream client {host}",
    "INFO Health check passed: 0 errors, 0 failed probes, database UP on {service}",
    "INFO Flyway successfully validated {mig_ver} migrations (execution time 00:00.120s)",
    "INFO Container {service} running smoothly, memory usage 42%, cpu 11%",
    "GET /api/v1/projects/{count}/logs HTTP/1.1 200 OK 18ms",
    "INFO Connected to Redis cluster {host} successfully on retry 0",
    "INFO JWT authentication succeeded for user {user} (0 failed attempts)",
    "INFO Password policy validator initialized for auth-service",
    "INFO Deadlock detector interval configured to 1000ms on {db}",
    "INFO Docker container {service} started and healthy on port {port}",
    "INFO Blackbox HTTP probe succeeded with 200 OK for {endpoint} in 42ms",
    "INFO SSL certificate for {host} valid for 240 days (no renewal required)",
    "INFO CI workflow '{workflow}' passed all {count} unit tests on branch {branch}",
    "INFO npm ci completed cleanly in 14s with 0 vulnerabilities",
    "INFO Docker image {image} built and pushed successfully",
    "INFO SLO availability healthy: 99.98% (target {slo_pct}%) with 98% error budget remaining",
    "INFO AWS billing check complete: {aws_service} spend ${usd_base} within monthly budget",
    "INFO Prometheus scrape succeeded for {metric} in 12ms (0 anomalies)",
    "INFO Kubernetes pod {pod} transitioned to Running and Ready (0 restarts)",
    "INFO Graceful shutdown completed cleanly with exit code 0 in {service}",
    "INFO No crashloop or OOM events observed in namespace {ns} during last 24h",
    "INFO Configuration file {file} loaded and validated successfully",
    "DEBUG Connection pool stats: active=2, idle=8, waiting=0, total=10 on {service}",
    "INFO Disk usage healthy at 31% on /var/lib/postgresql/data",
    "INFO Alert correlation queue idle: 0 unresolved spikes for {service}",
    "INFO Git merge completed cleanly without conflicts on branch {branch}",
    "INFO TypeScript check passed: 0 errors, 0 warnings",
    "INFO Request completed POST /api/v1/deployments/{count} 201 Created 84ms",
    "INFO Scheduled backup finished for {db} with 0 errors in 4.2s",
    "DEBUG Upstream {host}:{port} keepalive connection reused",
]

# Unseen held-out OOD benchmark probes (NEVER used in training!)
OOD_BENCHMARK_PROBES: List[Tuple[str, str]] = [
    # Hard negatives (must stay NORMAL_TELEMETRY!)
    ("NORMAL_TELEMETRY", "INFO HikariPool-1 - Start completed in 248ms (maxPoolSize=20)"),
    ("NORMAL_TELEMETRY", "INFO Configured OOM killer score adj to 0 for healthy worker"),
    ("NORMAL_TELEMETRY", "INFO HTTP timeout set to 30000ms for upstream client"),
    ("NORMAL_TELEMETRY", "INFO Health check passed: 0 errors, 0 failed probes, database UP"),
    ("NORMAL_TELEMETRY", "INFO Flyway successfully validated 34 migrations (execution time 00:00.120s)"),
    ("NORMAL_TELEMETRY", "INFO Container web-1 running smoothly, memory usage 42%, cpu 11%"),
    ("NORMAL_TELEMETRY", "GET /api/v1/projects/1/logs HTTP/1.1 200 OK 18ms"),
    ("NORMAL_TELEMETRY", "INFO Connected to Redis cluster successfully on retry 0"),
    ("NORMAL_TELEMETRY", "INFO AWS spend report: $180 on S3, well below $500 budget"),
    ("NORMAL_TELEMETRY", "INFO GitHub Actions CI passed: 142 tests green, 0 failed"),
    ("NORMAL_TELEMETRY", "INFO SLO target 99.9% met cleanly; observed 99.99%"),
    ("NORMAL_TELEMETRY", "INFO Blackbox probe https://app.local/readyz returned 200 in 35ms"),
    # Kubernetes
    ("KUBERNETES_OOM_KILLED", "Pod billing-api-5f8d9 killed due to out of memory, exit code 137"),
    ("KUBERNETES_OOM_KILLED", "java.lang.OutOfMemoryError: Java heap space in worker"),
    ("KUBERNETES_CRASHLOOP_BACKOFF", "Readiness probe failed: HTTP probe failed with statuscode: 503"),
    ("KUBERNETES_CRASHLOOP_BACKOFF", "ImagePullBackOff: Failed to pull image ghcr.io/org/app:v2.4"),
    ("KUBERNETES_CRASHLOOP_BACKOFF", "Error creating bean with name dataSource defined in class path"),
    # Database / Spring Boot
    ("SPRING_BOOT_HIKARICP", "SQLTransientConnectionException: pool-main - Connection is not available after 30000ms"),
    ("SPRING_BOOT_HIKARICP", "could not obtain JDBC connection; database pool saturated"),
    ("SPRING_BOOT_FLYWAY_MISMATCH", "FlywayException: Validate failed: Detected failed migration to version 21"),
    ("POSTGRESQL_DEADLOCK", "pq: deadlock detected while updating orders row"),
    # Network / Nginx / Blackbox
    ("NGINX_UPSTREAM_REFUSED", "upstream prematurely closed connection while reading response header from upstream"),
    ("BLACKBOX_PROBE_FAILURE", "Blackbox HTTP probe returned 502 Bad Gateway for https://api.example.com/health"),
    ("BLACKBOX_PROBE_FAILURE", "probe_ssl_earliest_cert_expiry: SSL certificate expires soon on https://edge.local"),
    ("NETWORK_CONNECTION_FAILURE", "x509: certificate has expired or is not yet valid"),
    ("NETWORK_CONNECTION_FAILURE", "lookup db.prod.internal: no such host"),
    # Node.js
    ("NODEJS_UNHANDLED_REJECTION", "TypeError: Cannot read properties of undefined (reading 'id') at async handleOrder"),
    ("NODEJS_UNHANDLED_REJECTION", "Unhandled promise rejection in Express middleware: ECONNRESET"),
    # Docker
    ("DOCKER_RUNTIME_FAILURE", "docker: Error response from daemon: driver failed programming external connectivity, port 8080 already allocated"),
    ("DOCKER_RUNTIME_FAILURE", "failed to solve: process '/bin/sh -c npm ci' did not complete successfully: exit code: 1"),
    # Auth
    ("AUTHENTICATION_FAILURE", "io.jsonwebtoken.ExpiredJwtException: JWT expired at 2026-12-21T00:00:00Z"),
    ("AUTHENTICATION_FAILURE", "FATAL: password authentication failed for user \"opspilot\""),
    # Resource Exhaustion
    ("RESOURCE_EXHAUSTION", "write /var/log/app.log: no space left on device"),
    ("RESOURCE_EXHAUSTION", "socket: too many open files"),
    # Config
    ("CONFIG_FILE_ERROR", "Cannot bind property server.port: invalid integer 'abc'"),
    ("CONFIG_FILE_ERROR", "ENOENT: no such file or directory, open '/app/.env.production'"),
    # CI/CD
    ("CI_BUILD_TEST_FAILURE", "FAIL src/components/Dashboard.test.tsx > renders live health (expected 200 received 500)"),
    ("CI_BUILD_TEST_FAILURE", "ERROR in src/App.tsx(42,7): error TS2322: Type 'string' is not assignable to type 'number'"),
    ("CI_BUILD_TEST_FAILURE", "npm ERR! code ERESOLVE unable to resolve dependency tree for react@19"),
    ("CI_PIPELINE_GOVERNANCE_FAILURE", "remote: Permission to org/repo.git denied to github-actions[bot]."),
    ("CI_PIPELINE_GOVERNANCE_FAILURE", "CONFLICT (content): Merge conflict in backend/core-service/src/main/java/App.java"),
    # SLO / Cost / Metric Anomaly
    ("SLO_ERROR_BUDGET_BREACH", "SLO availability breach: orders-api observed 98.12% vs 99.90% target (9.4x burn rate)"),
    ("CAPACITY_COST_ANOMALY", "AWS cost anomaly detected: Amazon EC2 daily spend jumped to $1450 vs $320 baseline"),
    ("METRIC_ANOMALY_SPIKE", "node CPU usage reached 98.4% exceeding threshold 90%"),
    # Service Crash / Warning
    ("SERVICE_CRASH", "segfault at 0 ip 00007f34 sp 00007ffd error 4 in libc.so.6"),
    ("SERVICE_CRASH", "panic: runtime error: invalid memory address or nil pointer dereference"),
    ("WARNING_ANOMALY", "WARN Retry attempt 3/5 for webhook delivery took 4200ms"),
]


def _normalize_dedup_key(msg: str) -> str:
    return re.sub(r"\s+", " ", msg.strip().lower())


def _format_log_envelope(rng: random.Random, level: str, service: str, body: str) -> str:
    style = rng.randint(0, 5)
    if style == 0:
        return body
    elif style == 1:
        return f"{level} [{service}] {body}"
    elif style == 2:
        return f"2026-12-22T{rng.randint(0,23):02d}:{rng.randint(0,59):02d}:{rng.randint(0,59):02d}Z {level} {service}: {body}"
    elif style == 3:
        return f"[{level}] {body}"
    elif style == 4:
        return f"service={service} level={level} msg=\"{body}\""
    else:
        return body


def build_dataset(per_class_target: int = 380, output_dir: str = DEFAULT_DATA_DIR):
    rng = random.Random(SEED)
    os.makedirs(output_dir, exist_ok=True)

    ood_keys = {_normalize_dedup_key(m) for _, m in OOD_BENCHMARK_PROBES}
    seen_msgs = set(ood_keys)

    # 1. Build rich remediation & synthetic classification dataset
    remediation_records: List[Dict[str, Any]] = []
    classifier_records: List[Dict[str, Any]] = []
    sample_id = 1

    for spec in DOMAIN_SPECS:
        cat = spec["category"]
        sev = spec["severity"]
        templates = spec["templates"]
        generated = 0
        attempts = 0
        max_attempts = per_class_target * 25
        rem_added = 0
        rem_target = 160

        while generated < per_class_target and attempts < max_attempts:
            attempts += 1
            ctx = _ctx(rng)
            raw_msg = rng.choice(templates).format(**ctx)
            level = rng.choice(LEVEL_WARN) if cat == "WARNING_ANOMALY" else rng.choice(LEVEL_ERR)
            # Only wrap envelope ~55% of the time so model works on raw AND structured logs
            msg = _format_log_envelope(rng, level, ctx["service"], raw_msg) if rng.random() < 0.55 else raw_msg
            key = _normalize_dedup_key(msg)
            if key in seen_msgs:
                continue
            seen_msgs.add(key)

            classifier_records.append({
                "dataset": "OpsPilot-AIOps-v2",
                "system": ctx["service"],
                "level": level,
                "message": msg,
                "template": cat,
                "is_anomaly": 1,
                "category": cat,
            })
            generated += 1

            if rem_added < rem_target:
                remediation_text = "\n".join(
                    f"{i+1}. {step.format(**ctx)}" for i, step in enumerate(spec["remediation"])
                )
                remediation_records.append({
                    "id": sample_id,
                    "domain": cat,
                    "severity": sev,
                    "prompt": f"Analyze incident and error logs for {ctx['service']} ({ctx['version']})",
                    "input_context": {
                        "deploymentId": sample_id,
                        "projectName": ctx["service"],
                        "version": ctx["version"],
                        "commit": ctx["commit"],
                        "errorLogs": [{"sourceService": ctx["service"], "logLevel": level, "message": raw_msg}],
                    },
                    "expected_response": {
                        "rootCause": spec["root_cause"].format(**ctx),
                        "confidence": f"High (92%) — {cat}",
                        "summary": spec["summary"].format(**ctx),
                        "suggestedRemediation": remediation_text,
                    },
                })
                sample_id += 1
                rem_added += 1

    # 2. Generate diverse hard-negative NORMAL_TELEMETRY examples (crucial for low FP rate!)
    hn_target = 650
    hn_generated = 0
    hn_attempts = 0
    while hn_generated < hn_target and hn_attempts < hn_target * 20:
        hn_attempts += 1
        ctx = _ctx(rng)
        raw_msg = rng.choice(HARD_NEGATIVE_NORMAL_TEMPLATES).format(**ctx)
        level = rng.choice(LEVEL_INFO)
        msg = _format_log_envelope(rng, level, ctx["service"], raw_msg) if rng.random() < 0.45 else raw_msg
        key = _normalize_dedup_key(msg)
        if key in seen_msgs:
            continue
        seen_msgs.add(key)
        classifier_records.append({
            "dataset": "OpsPilot-HardNegative",
            "system": ctx["service"],
            "level": level,
            "message": msg,
            "template": "NORMAL_HARD_NEGATIVE",
            "is_anomaly": 0,
            "category": "NORMAL_TELEMETRY",
        })
        hn_generated += 1

    # Save remediation dataset
    rem_path = os.path.join(output_dir, "opspilot_aiops_dataset.jsonl")
    with open(rem_path, "w", encoding="utf-8") as f:
        for entry in remediation_records:
            f.write(json.dumps(entry) + "\n")

    # Save synthetic multi-feature classifier dataset (unique!)
    syn_cls_path = os.path.join(output_dir, "opspilot_feature_telemetry.jsonl")
    with open(syn_cls_path, "w", encoding="utf-8") as f:
        for entry in classifier_records:
            f.write(json.dumps(entry) + "\n")

    # Save held-out OOD benchmark suite
    ood_path = os.path.join(output_dir, "ood_feature_benchmark.jsonl")
    with open(ood_path, "w", encoding="utf-8") as f:
        for cat, msg in OOD_BENCHMARK_PROBES:
            f.write(json.dumps({"category": cat, "message": msg}) + "\n")

    counts = Counter(r["category"] for r in classifier_records)
    print(f"Generated {len(classifier_records)} UNIQUE feature telemetry records across {len(counts)} classes -> {syn_cls_path}")
    print(f"Generated {len(remediation_records)} remediation pairs across {len(DOMAIN_SPECS)} feature domains -> {rem_path}")
    print(f"Saved {len(OOD_BENCHMARK_PROBES)} held-out OOD feature probes -> {ood_path}")
    return syn_cls_path


if __name__ == "__main__":
    build_dataset()
