#!/usr/bin/env python3
"""
OpsPilot AIOps Dataset Generator
Generates curated domain-specific incident-to-remediation training data for
fine-tuning small language models (SLMs) on enterprise DevOps/SRE telemetry.
"""

import json
import os
import random
from typing import List, Dict, Any

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DATA_DIR = os.path.join(BASE_DIR, "data")
SEED = 42

DOMAINS = [
    {
        "domain": "SPRING_BOOT_HIKARICP",
        "service": "order-service",
        "error_patterns": [
            "HikariPool-1 - Connection is not available, request timed out after 30005ms.",
            "org.postgresql.util.PSQLException: FATAL: remaining connection slots are reserved for non-replication superuser connections",
            "org.hibernate.exception.JDBCConnectionException: Unable to acquire JDBC Connection"
        ],
        "root_cause": "Database connection pool exhaustion caused by unclosed connections or long-running unindexed queries in {service}.",
        "summary": "Deployment introduced version {version} which saturated the HikariCP connection pool. All {connections} pool connections were locked, causing cascading HTTP 500 timeouts across dependent services.",
        "remediation": [
            "Increase maximum connection pool size: set SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE=30 in environment config.",
            "Inspect slow queries in PostgreSQL using `SELECT * FROM pg_stat_activity WHERE state != 'idle';` and verify index coverage.",
            "Rollback {service} to previous stable version if unclosed transactions persist in OrderRepository.java."
        ]
    },
    {
        "domain": "SPRING_BOOT_FLYWAY_MISMATCH",
        "service": "core-service",
        "error_patterns": [
            "org.flywaydb.core.api.exception.FlywayValidateException: Validate failed: Migration checksum mismatch for migration version 18",
            "Applied to database : -182947192, Resolved locally : 194829104",
            "Flyway failed to initialize database schema"
        ],
        "root_cause": "Flyway migration checksum mismatch: migration script V18 was modified after already being applied to the target database.",
        "summary": "Application boot failed during database migration check. A previously executed SQL migration file was altered in commit {commit}, invalidating the deterministic schema validation.",
        "remediation": [
            "Run Flyway repair against the target schema to align checksums: `./mvnw flyway:repair` or execute `UPDATE flyway_schema_history SET checksum = <new_checksum> WHERE version = '18';`.",
            "Revert local modifications to V18 and author a new incremented migration file (V19__*.sql) for additional schema changes.",
            "Restart {service} container once migration checksums are synchronized."
        ]
    },
    {
        "domain": "KUBERNETES_OOM_KILLED",
        "service": "analytics-worker",
        "error_patterns": [
            "Pod [{service}-7c8d9-2bx8w] terminated with ExitCode 137 (OOMKilled)",
            "cgroup out of memory: Killed process 412 (java) total-vm:4218920kB, anon-rss:1048576kB, file-rss:0kB",
            "Container failed liveness probe, pod entering CrashLoopBackOff"
        ],
        "root_cause": "Container memory limit exceeded ({memory_limit}); process was forcefully terminated with signal 9 (SIGKILL) by Linux cgroups.",
        "summary": "Version {version} of {service} breached its assigned cgroup memory boundary during peak traffic. The Linux kernel OOM killer terminated the JVM process, triggering pod restarts.",
        "remediation": [
            "Increase Kubernetes memory request/limit: patch deployment with `resources.limits.memory: {increased_limit}`.",
            "Tune JVM container ergonomics by setting `-XX:MaxRAMPercentage=75.0` to leave memory headroom for off-heap and metaspace.",
            "Review recent memory allocations and check for memory leaks in data processing batches."
        ]
    },
    {
        "domain": "KUBERNETES_CRASHLOOP_BACKOFF",
        "service": "payment-gateway",
        "error_patterns": [
            "Back-off restarting failed container payment-service in pod {service}-6d9f8-qz12k",
            "org.springframework.beans.factory.NoSuchBeanDefinitionException: No qualifying bean of type 'com.opspilot.client.StripeClient' available",
            "Application run failed due to BeanCreationException"
        ],
        "root_cause": "Spring Boot dependency injection failure: required bean 'StripeClient' could not be instantiated due to missing API secret.",
        "summary": "Container failed during startup phase. The application threw NoSuchBeanDefinitionException because the required environment variable STRIPE_API_KEY was not populated in the deployment secret.",
        "remediation": [
            "Verify Kubernetes secret mounting: ensure `payment-secrets` secret is linked in the deployment manifest.",
            "Inspect container startup logs using `kubectl logs {service}-6d9f8-qz12k --previous`.",
            "Deploy the missing secret key with `kubectl create secret generic payment-secrets --from-literal=STRIPE_API_KEY=***`."
        ]
    },
    {
        "domain": "NGINX_UPSTREAM_REFUSED",
        "service": "edge-proxy",
        "error_patterns": [
            "[error] 28#28: *1402 connect() failed (111: Connection refused) while connecting to upstream, client: 172.18.0.1, server: opspilot.jestin16.dev, request: \"POST /api/v1/auth/login HTTP/1.1\", upstream: \"http://172.18.0.7:8082/api/v1/auth/login\"",
            "502 Bad Gateway returned to client",
            "Upstream server core-service failed healthcheck"
        ],
        "root_cause": "Nginx edge proxy received connection refused (111) because upstream core-service container was restarting or unbound.",
        "summary": "Nginx routed incoming client traffic to upstream host core-service:8082, but the TCP socket was refused. This occurred during container recreation when the new IP was not yet resolvable.",
        "remediation": [
            "Ensure dynamic DNS resolution is active in Nginx: verify `resolver 127.0.0.11 valid=10s ipv6=off;` in nginx.conf.",
            "Check upstream container health using `docker inspect --format='{{.State.Health.Status}}' opspilot-core-service`.",
            "Implement rolling restart strategy with health readiness checks before tearing down existing upstream instances."
        ]
    },
    {
        "domain": "NODEJS_UNHANDLED_REJECTION",
        "service": "notification-service",
        "error_patterns": [
            "UnhandledPromiseRejection: Error: connect ECONNREFUSED 10.0.12.45:6379",
            "at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1494:16)",
            "Process exited with status code 1"
        ],
        "root_cause": "Node.js unhandled promise rejection: Redis cluster socket connection refused at 10.0.12.45:6379.",
        "summary": "Version {version} attempted to establish connection to Redis caching cluster, but the target endpoint was unreachable. Without a rejection handler, the Node process exited abruptly.",
        "remediation": [
            "Verify Redis connectivity and network security groups between notification-service and Redis host.",
            "Add automatic reconnection and backoff configuration to Redis client options (retryStrategy, maxRetriesPerRequest: null).",
            "Wrap top-level asynchronous socket initialization in try/catch to prevent unhandled promise termination."
        ]
    },
    {
        "domain": "POSTGRESQL_DEADLOCK",
        "service": "inventory-service",
        "error_patterns": [
            "org.postgresql.util.PSQLException: ERROR: deadlock detected",
            "Detail: Process 18491 waits for ExclusiveLock on tuple (42, 19) of relation 16402; blocked by process 18502.",
            "Transaction rollback initiated due to concurrent lock conflict"
        ],
        "root_cause": "Concurrent database transaction deadlock in inventory update operations.",
        "summary": "Two concurrent transactions attempted to acquire row-level locks on inventory records in opposing sequence, triggering PostgreSQL's automatic deadlock resolution and transaction cancellation.",
        "remediation": [
            "Enforce deterministic ordering when locking multiple rows (e.g., `ORDER BY item_id ASC FOR UPDATE`).",
            "Keep database transactions as short as possible; move third-party network calls outside the `@Transactional` boundary.",
            "Implement retry annotations `@Retryable(value = CannotAcquireLockException.class, maxAttempts = 3)` in service layer."
        ]
    },
    {
        "domain": "NETWORK_CONNECTION_FAILURE",
        "service": "gateway-client",
        "error_patterns": [
            "ERROR connect ECONNREFUSED 10.0.2.15:5432 socket hang up",
            "java.net.ConnectException: Connection timed out (ETIMEDOUT) calling https://payments.internal:8443",
            "DNS resolution failed: temporary failure in name resolution for postgres.opspilot.svc.cluster.local",
            "TLS handshake failure with upstream endpoint: no route to host"
        ],
        "root_cause": "Upstream network socket, DNS lookup, or TLS connection failed in {service} ({version}).",
        "summary": "Network communication between {service} and downstream dependencies failed due to refused sockets, DNS lookup errors, or TLS handshake timeouts.",
        "remediation": [
            "Verify service DNS resolution and endpoint reachability from the {service} container/pod.",
            "Check Kubernetes NetworkPolicies, security groups, and TLS certificate validity.",
            "Confirm upstream target ports and connection timeouts before retrying rollout."
        ]
    },
    {
        "domain": "CONFIG_FILE_ERROR",
        "service": "config-loader",
        "error_patterns": [
            "YamlException: invalid configuration property spring.datasource.url in application.yml",
            "Failed to bind properties under 'opspilot.alert' to AlertConfig: missing required property",
            "SyntaxError: malformed config JSON in /etc/opspilot/config.json at line 14",
            "java.io.FileNotFoundException: /etc/opspilot/secrets.properties (No such file or directory)"
        ],
        "root_cause": "Application configuration parsing or required property validation failed in {service} ({version}).",
        "summary": "Startup of {service} halted because an environment variable, YAML/JSON file, or Kubernetes ConfigMap key was invalid or missing.",
        "remediation": [
            "Validate YAML/JSON syntax and mounted ConfigMap/Secret keys for {service}.",
            "Verify all required environment variables are injected in the deployment spec.",
            "Compare recent config changes against commit {commit} before rolling back."
        ]
    },
    {
        "domain": "RESOURCE_EXHAUSTION",
        "service": "telemetry-ingestor",
        "error_patterns": [
            "java.io.IOException: No space left on device while writing WAL segment",
            "Too many open files (ulimit -n exhausted) on worker node for {service}",
            "CPU throttling exceeded 92% of CFS quota; ephemeral-storage pressure warning triggered",
            "Disk space 99% full on /var/lib/postgresql/data in {service}"
        ],
        "root_cause": "Host or container exhausted CPU quota, disk space, ephemeral storage, or open file descriptors in {service}.",
        "summary": "Runtime capacity limits saturated during {version} workload execution in {service}, causing degraded responses or disk write failures.",
        "remediation": [
            "Inspect disk, inode, and file descriptor usage (`df -h`, `ulimit -n`) and prune stale logs/artifacts.",
            "Review CPU throttling and HPA scaling thresholds for {service}.",
            "Right-size container requests/limits and verify backpressure on worker queues."
        ]
    },
    {
        "domain": "AUTHENTICATION_FAILURE",
        "service": "auth-service",
        "error_patterns": [
            "JWT signature validation failed: expired bearer token rejected for client in {service}",
            "401 Unauthorized: invalid API credentials for webhook endpoint in {service}",
            "403 Forbidden: permission denied accessing restricted project resource in {service}",
            "OAuth2 token exchange failed: bad credentials or revoked client secret"
        ],
        "root_cause": "Repeated authorization or authentication rejections detected in {service} due to invalid tokens or insufficient permissions.",
        "summary": "Incoming requests or service integrations presented expired JWT tokens, mismatched secrets, or lacked project permissions in {service}.",
        "remediation": [
            "Verify JWT signing secret and token expiration windows across core-service and edge clients.",
            "Check OAuth/webhook integration credentials and token scopes.",
            "Inspect audit logs for unauthorized access patterns or credential rotation drift."
        ]
    },
    {
        "domain": "SERVICE_CRASH",
        "service": "media-worker",
        "error_patterns": [
            "kernel: process {service}[2148] segfault at 0000000000000010 ip 00007f9a error 4",
            "FATAL runtime abort: SIGSEGV core dumped in worker thread ({service})",
            "Process terminated abruptly with signal SIGABRT (core dumped) during request handling",
            "Fatal native panic: worker died unexpectedly in {service}"
        ],
        "root_cause": "Process crashed with fatal signal or unhandled native runtime abort in {service}.",
        "summary": "The worker process in {service} ({version}) terminated abnormally with SIGSEGV/SIGABRT, interrupting active requests.",
        "remediation": [
            "Inspect systemd core dumps and stderr crash traces around termination time.",
            "Verify native library dependencies, glibc versions, and container memory alignment.",
            "Restart {service} cleanly and enable verbose diagnostics if crashes recur."
        ]
    }
]

def generate_sample(sample_id: int) -> Dict[str, Any]:
    template = random.choice(DOMAINS)
    version = f"v{random.randint(1, 3)}.{random.randint(0, 9)}.{random.randint(0, 15)}"
    commit_sha = f"{random.getrandbits(32):08x}"
    connections = random.choice([10, 20, 30])
    mem_limit = random.choice(["512Mi", "1Gi", "2Gi"])
    inc_limit = "2Gi" if mem_limit == "1Gi" else "4Gi"
    
    context = {
        "service": template["service"],
        "version": version,
        "commit": commit_sha,
        "connections": connections,
        "memory_limit": mem_limit,
        "increased_limit": inc_limit
    }
    
    error_count = random.randint(3, 25)
    selected_patterns = template["error_patterns"]
    logs = []
    for i in range(error_count):
        pattern = random.choice(selected_patterns)
        logs.append({
            "sourceService": template["service"],
            "logLevel": "ERROR",
            "message": pattern.format(**context)
        })
        
    root_cause = template["root_cause"].format(**context)
    summary = template["summary"].format(**context)
    remediation_steps = [r.format(**context) for r in template["remediation"]]
    remediation_text = "\n".join([f"{i+1}. {step}" for i, step in enumerate(remediation_steps)])
    
    confidence_pct = random.randint(88, 97)
    confidence = f"High ({confidence_pct}%) — {error_count} correlated errors detected within 10-minute deployment window"
    
    user_prompt = f"Analyze incident and error logs for deployment #{sample_id} ({template['service']} {version})"
    
    system_instruction = (
        "You are OpsPilot AIOps Assistant, a world-class site reliability engineer and observability diagnostic intelligence. "
        "Analyze the provided deployment metadata and correlated system logs. "
        "Identify the root cause, assign a calibrated confidence score, summarize the operational impact, and formulate a 3-step prescriptive remediation plan."
    )
    
    model_output = {
        "rootCause": root_cause,
        "confidence": confidence,
        "summary": summary,
        "suggestedRemediation": remediation_text
    }
    
    return {
        "id": sample_id,
        "domain": template["domain"],
        "prompt": user_prompt,
        "system": system_instruction,
        "input_context": {
            "deploymentId": sample_id,
            "projectName": template["service"],
            "version": version,
            "commit": commit_sha,
            "errorLogs": logs
        },
        "expected_response": model_output
    }

def build_dataset(count: int = 2400, output_dir: str = DEFAULT_DATA_DIR):
    random.seed(SEED)
    os.makedirs(output_dir, exist_ok=True)
    dataset = [generate_sample(i + 1) for i in range(count)]
    
    jsonl_path = os.path.join(output_dir, "opspilot_aiops_dataset.jsonl")
    with open(jsonl_path, "w", encoding="utf-8") as f:
        for entry in dataset:
            f.write(json.dumps(entry) + "\n")
            
    print(f"Generated {count} high-fidelity AIOps incident samples across {len(DOMAINS)} domains at {jsonl_path}")
    return jsonl_path

if __name__ == "__main__":
    build_dataset(2400)
