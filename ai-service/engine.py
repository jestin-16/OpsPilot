"""
OpsPilot Sovereign AIOps Engine
Deep Pre-LN Dual-Pooling Transformer & Multi-Tier Telemetry Diagnostic Intelligence.
Serves calibrated 22-class neural inference (ONNX INT8 / FP32 / PyTorch), 21-domain
Seq2Seq remediation generation, CI/CD & cross-tool error diagnosis, deployment risk
assessment, and vocabulary drift detection across every OpsPilot platform feature.
"""

import os
import time
import json
import re
from typing import Dict, Any, List, Optional, Tuple
from pydantic import BaseModel, Field

import torch
import torch.nn.functional as F

from model_def import OptimizedLogTransformer, LogTokenizer, SeqTokenizer, AIOpsSeq2SeqTransformer

try:
    import onnxruntime as ort
    import numpy as np
    ONNX_AVAILABLE = True
except ImportError:
    ONNX_AVAILABLE = False

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")


class LogItem(BaseModel):
    logId: Optional[int] = None
    sourceService: Optional[str] = "unknown"
    logLevel: Optional[str] = "INFO"
    message: str = ""
    timestamp: Optional[str] = None


class DiagnosisRequest(BaseModel):
    deploymentId: Optional[int] = None
    projectName: Optional[str] = "unknown"
    version: Optional[str] = "latest"
    environment: Optional[str] = "production"
    prompt: Optional[str] = ""
    errorLogs: List[LogItem] = []


class DiagnosisResponse(BaseModel):
    query: str
    rootCause: str
    confidence: str
    summary: str
    suggestedRemediation: str
    correlatedDeploymentId: Optional[int] = None
    correlatedDeploymentVersion: Optional[str] = None
    engineModel: str
    inferenceLatencyMs: int


class PipelineAnalysisRequest(BaseModel):
    runId: Optional[int] = None
    projectName: Optional[str] = "repository"
    workflowName: Optional[str] = "CI/CD Workflow"
    provider: Optional[str] = "GITHUB_ACTIONS"
    branch: Optional[str] = "main"
    commitSha: Optional[str] = ""
    commitMessage: Optional[str] = ""
    author: Optional[str] = ""
    status: Optional[str] = "FAILED"
    exitCode: Optional[int] = None
    logs: Optional[str] = ""


class PipelineAnalysisResponse(BaseModel):
    runId: Optional[int] = None
    errorCategory: str
    failedStep: str
    errorSnippet: str
    howItOccurred: str
    howToRectify: str
    summary: str
    confidence: str
    engineModel: str
    inferenceLatencyMs: int


class ErrorAnalysisRequest(BaseModel):
    tool: Optional[str] = "SYSTEM"
    title: Optional[str] = ""
    message: Optional[str] = ""
    projectName: Optional[str] = "workspace"
    resourceName: Optional[str] = ""
    logs: Optional[str] = ""


class ErrorAnalysisResponse(BaseModel):
    tool: str
    errorCategory: str
    howItOccurred: str
    howToRectify: str
    summary: str
    confidence: str
    engineModel: str
    inferenceLatencyMs: int


class RiskAssessmentRequest(BaseModel):
    projectName: Optional[str] = "service"
    version: Optional[str] = "latest"
    environment: Optional[str] = "production"
    logs: List[str] = Field(default_factory=list)
    openIncidents: int = 0
    activeAlerts: int = 0
    recentFailedPipelines: int = 0
    sloBurnRate: float = 0.0
    costDeltaPct: float = 0.0
    filesChanged: int = 0


class RiskAssessmentResponse(BaseModel):
    projectName: str
    version: str
    environment: str
    riskScore: int
    riskLevel: str
    dominantCategory: str
    topSignals: List[str]
    recommendations: List[str]
    engineModel: str
    inferenceLatencyMs: int


# Unified mapping between every OpsPilot platform feature and AI model capabilities
FEATURE_MODEL_MAP: Dict[str, Dict[str, Any]] = {
    "log_classification": {
        "feature": "Log Management & Live Stream Classification",
        "endpoints": ["/api/v1/ai/classify", "/api/v1/ai/classify/batch"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": "ALL_22_CLASSES",
    },
    "deployment_diagnostics": {
        "feature": "Deployment Diagnostics & Window Correlation",
        "endpoints": ["/api/v1/ai/diagnose"],
        "models": ["OptimizedLogTransformer-v2", "AIOpsSeq2SeqTransformer"],
        "classes": "ALL_21_FAULT_CLASSES",
    },
    "deployment_risk_assessment": {
        "feature": "Deployment Risk Scoring & Pre-Release Gate",
        "endpoints": ["/api/v1/ai/assess-risk"],
        "models": ["OptimizedLogTransformer-v2 (Calibrated)"],
        "classes": ["CI_BUILD_TEST_FAILURE", "CI_PIPELINE_GOVERNANCE_FAILURE", "SLO_ERROR_BUDGET_BREACH", "METRIC_ANOMALY_SPIKE"],
    },
    "cicd_pipeline_intelligence": {
        "feature": "CI/CD & GitHub Actions Failure Analysis",
        "endpoints": ["/api/v1/ai/analyze-pipeline"],
        "models": ["OptimizedLogTransformer-v2", "CICD_FAILURE_TAXONOMY"],
        "classes": ["CI_BUILD_TEST_FAILURE", "CI_PIPELINE_GOVERNANCE_FAILURE", "DOCKER_RUNTIME_FAILURE", "NETWORK_CONNECTION_FAILURE"],
    },
    "cross_tool_error_notifications": {
        "feature": "Notification Center Cross-Tool Error Enrichment",
        "endpoints": ["/api/v1/ai/analyze-error"],
        "models": ["OptimizedLogTransformer-v2", "AIOpsSeq2SeqTransformer"],
        "classes": "ALL_21_FAULT_CLASSES",
    },
    "kubernetes_pod_monitoring": {
        "feature": "Kubernetes Cluster, Pods & Probes Monitoring",
        "endpoints": ["/api/v1/ai/classify/batch", "/api/v1/ai/analyze-error", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["KUBERNETES_OOM_KILLED", "KUBERNETES_CRASHLOOP_BACKOFF", "RESOURCE_EXHAUSTION"],
    },
    "docker_runtime_monitoring": {
        "feature": "Docker Runtime, Daemon & Container Build Monitoring",
        "endpoints": ["/api/v1/ai/classify", "/api/v1/ai/analyze-error", "/api/v1/ai/analyze-pipeline"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["DOCKER_RUNTIME_FAILURE", "RESOURCE_EXHAUSTION", "CONFIG_FILE_ERROR"],
    },
    "blackbox_synthetic_probes": {
        "feature": "Blackbox HTTP/DNS/TLS & Browser Probes",
        "endpoints": ["/api/v1/ai/classify", "/api/v1/ai/analyze-error", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["BLACKBOX_PROBE_FAILURE", "NGINX_UPSTREAM_REFUSED", "NETWORK_CONNECTION_FAILURE"],
    },
    "prometheus_anomaly_monitoring": {
        "feature": "Whitebox / Prometheus Metrics & Anomaly Detection",
        "endpoints": ["/api/v1/ai/classify/batch", "/api/v1/ai/assess-risk", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["METRIC_ANOMALY_SPIKE", "RESOURCE_EXHAUSTION", "WARNING_ANOMALY"],
    },
    "slo_error_budgets": {
        "feature": "SLO / SLI Objectives & Error Budget Attribution",
        "endpoints": ["/api/v1/ai/analyze-error", "/api/v1/ai/assess-risk", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["SLO_ERROR_BUDGET_BREACH", "METRIC_ANOMALY_SPIKE"],
    },
    "capacity_aws_cost_optimization": {
        "feature": "Capacity Planning, Right-Sizing & AWS Cost Anomalies",
        "endpoints": ["/api/v1/ai/analyze-error", "/api/v1/ai/assess-risk", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2"],
        "classes": ["CAPACITY_COST_ANOMALY", "RESOURCE_EXHAUSTION"],
    },
    "incident_investigation_remediation": {
        "feature": "Incident Investigation, Root Cause & Guided Remediation",
        "endpoints": ["/api/v1/ai/diagnose", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2", "AIOpsSeq2SeqTransformer"],
        "classes": "ALL_21_FAULT_CLASSES",
    },
    "sovereign_copilot_agent": {
        "feature": "Sovereign AI Copilot & Multi-Step RBAC Tool Agent",
        "endpoints": ["/api/v1/ai/chat", "/api/v1/ai/agent"],
        "models": ["OptimizedLogTransformer-v2", "AIOpsSeq2SeqTransformer", "Ollama SLM (optional)"],
        "classes": "ALL_22_CLASSES",
    },
    "drift_and_model_governance": {
        "feature": "Model Observability, Calibration, Drift Check & Retraining",
        "endpoints": ["/api/v1/ai/health", "/api/v1/ai/model-info", "/api/v1/ai/metrics", "/api/v1/ai/drift-check", "/api/v1/ai/capabilities"],
        "models": ["LogTokenizer-v2", "TemperatureScaler", "OpsPilot-Adaptive-Retrainer-v2"],
        "classes": "ALL_22_CLASSES",
    },
}

# Domain Diagnostic Knowledge for CI/CD & GitHub Actions sub-categories
CICD_FAILURE_TAXONOMY = [
    {
        "category": "CI_PERMISSION_AUTH_ERROR",
        "patterns": [
            r"401\s*unauthorized", r"403\s*forbidden", r"permission denied",
            r"resource not accessible by integration", r"authentication failed",
            r"bad credentials", r"invalid token", r"token expired", r"denied to .+\.git",
            r"could not read username for", r"missing required secret"
        ],
        "how": "The workflow on branch `{branch}` failed in step **{step}** due to missing or insufficient credentials/permissions (`{snippet}`). Either a GitHub token/secret is missing, expired, or the workflow's `GITHUB_TOKEN` lacks the required `permissions:` scope.",
        "rectify": [
            "Check repository/environment secrets in GitHub Settings → Secrets and variables → Actions (`GITHUB_TOKEN`, deploy keys, or registry tokens).",
            "Add explicit minimal `permissions:` (e.g., `contents: read`, `packages: write`, `pull-requests: write`) to the workflow YAML.",
            "If pushing to a registry or cloning a private repo, rotate the expired PAT/API key and update the OpsPilot integration credentials."
        ]
    },
    {
        "category": "DOCKER_BUILD_FAILURE",
        "patterns": [
            r"failed to solve", r"executor failed running", r"dockerfile",
            r"docker build", r"manifest unknown", r"no space left on device",
            r"pull access denied", r"buildx failed", r"copy failed: file not found"
        ],
        "how": "The container build stage (**{step}**) on `{branch}` failed while assembling the Docker image (`{snippet}`). Common triggers include missing `COPY` source paths, base-image pull restrictions, or broken `RUN` commands inside the `Dockerfile`.",
        "rectify": [
            "Verify every `COPY` / `ADD` path in the `Dockerfile` matches the build context and `.dockerignore` does not exclude required artifacts.",
            "Reproduce locally with `docker build --no-cache .` to isolate the failing `RUN` layer.",
            "Ensure registry login (`docker/login-action`) runs before pushing or pulling private base images."
        ]
    },
    {
        "category": "DEPENDENCY_RESOLUTION_ERROR",
        "patterns": [
            r"npm err! code eresolve", r"could not resolve dependency", r"could not resolve dependencies",
            r"non-resolvable parent pom", r"could not find artifact", r"failed to collect dependencies",
            r"modulenotfounderror", r"no matching distribution found", r"econnreset.*registry",
            r"unable to resolve dependency tree", r"pip.*resolutionimpossible"
        ],
        "how": "Package/dependency resolution failed in **{step}** on branch `{branch}` (`{snippet}`). A declared package version is unavailable, incompatible with peer dependencies, or unreachable from the build runner.",
        "rectify": [
            "Verify lockfiles (`package-lock.json`, `pom.xml`, `requirements.txt`) are committed and up to date with recent changes in `{sha}`.",
            "Check peer-dependency conflicts or pinned versions locally (`npm ci` / `./mvnw dependency:resolve` / `pip check`).",
            "Clear stale runner dependency caches or verify private registry credentials if fetching internal artifacts."
        ]
    },
    {
        "category": "LINT_TYPECHECK_ERROR",
        "patterns": [
            r"error ts\d+:", r"typescript.*error", r"eslint", r"oxlint",
            r"prettier", r"flake8", r"ruff", r"mypy", r"typecheck failed",
            r"unused variable", r"is assigned a value but never used"
        ],
        "how": "Static analysis / TypeScript type-checking failed in **{step}** for commit `{sha}` on `{branch}` (`{snippet}`). Type mismatches or lint rule violations halted the CI gate before packaging.",
        "rectify": [
            "Run the type-checker/linter locally (`npx tsc --noEmit` / `npm run lint`) to view exact file and line diagnostics.",
            "Fix the reported type signature, missing import, or lint rule violation and commit the fix to `{branch}`.",
            "Verify strict compiler settings match between local development and CI."
        ]
    },
    {
        "category": "TEST_FAILURE",
        "patterns": [
            r"tests? failed", r"assertionerror", r"expected:.*but was:",
            r"surefire", r"there are test failures", r"failed tests:",
            r"pytest.*failed", r"vitest.*fail", r"jest.*fail", r"failures:\s*[1-9]"
        ],
        "how": "Automated test execution failed in **{step}** after commit `{sha}` on `{branch}` (`{snippet}`). One or more unit/integration assertions diverged from expected behavior.",
        "rectify": [
            "Inspect the failing test case reported in `{step}` and reproduce it locally (`./mvnw test -Dtest=...` / `npx vitest run` / `pytest`).",
            "Compare changes introduced in `{sha}` (`{commit_msg}`) against the failing assertion to see whether code logic or test fixtures need updating.",
            "If the failure is due to an environment dependency (DB/port/env var), verify test containers and CI service health checks."
        ]
    },
    {
        "category": "BUILD_COMPILE_ERROR",
        "patterns": [
            r"compilation failure", r"compilation error", r"cannot find symbol",
            r"syntaxerror", r"build failed", r"failed to execute goal",
            r"vite.*error", r"rollup.*error", r"gradle.*failed", r"javac"
        ],
        "how": "Compilation/bundling failed during **{step}** on branch `{branch}` (`{snippet}`). Source code syntax errors, missing symbols, or build-plugin errors prevented producing the runnable artifact.",
        "rectify": [
            "Open the first compiler error in `{step}` (`{snippet}`) — later errors are often cascading side effects.",
            "Run the full build locally (`./mvnw clean compile` or `npm run build`) to confirm all imports, types, and generated sources compile.",
            "Push the verified build fix to `{branch}` and re-trigger the workflow."
        ]
    },
    {
        "category": "GIT_MERGE_CONFLICT",
        "patterns": [
            r"merge conflict", r"conflict \(content\)", r"automatic merge failed",
            r"<<<<<<<", r"needs merge", r"failed to merge"
        ],
        "how": "Git integration on `{branch}` encountered an unresolved merge conflict in **{step}** (`{snippet}`), preventing the pull request or workflow checkout from completing.",
        "rectify": [
            "Pull the latest target branch (`git fetch origin && git merge origin/main`) locally.",
            "Resolve the conflicted files, remove conflict markers, and run tests locally.",
            "Push the resolved merge commit to update the pull request and re-run CI checks."
        ]
    },
    {
        "category": "INFRASTRUCTURE_TIMEOUT",
        "patterns": [
            r"timed out", r"timeout exceeded", r"the job running on runner .* has exceeded",
            r"connection timed out", r"etimedout", r"econnrefused", r"runner lost communication"
        ],
        "how": "Workflow execution in **{step}** timed out or lost connectivity to a required runner/service on `{branch}` (`{snippet}`).",
        "rectify": [
            "Check whether an external service, database, or network endpoint was unreachable during `{step}`.",
            "Add explicit command timeouts or health-wait loops for background services in the workflow.",
            "Re-run the failed job if it was a transient GitHub-hosted runner network blip."
        ]
    }
]

# Complete 22-class Domain Diagnostic Knowledge (15 core + 7 OpsPilot feature-mapped classes)
CATEGORY_TAXONOMY: Dict[str, Dict[str, Any]] = {
    "SPRING_BOOT_HIKARICP": {
        "title": "Database Connection Pool Starvation",
        "root_cause": "HikariCP connection pool exhaustion in {service} ({version}): all active connections were locked by long-running or unclosed database transactions.",
        "summary": "Deployment #{deployment_id} ({version}) saturated the database connection pool. Subsequent requests timed out waiting for connection acquisition.",
        "remediation": [
            "Increase HikariCP maximum pool size safely: `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE=30` (verify DB `max_connections`).",
            "Inspect active transactions in PostgreSQL: `SELECT pid, now() - xact_start AS duration, query FROM pg_stat_activity WHERE state != 'idle';`.",
            "Verify connection closing in repositories and roll back {service} to the previous stable version if leaks persist."
        ]
    },
    "KUBERNETES_OOM_KILLED": {
        "title": "Kubernetes Pod OOMKilled",
        "root_cause": "Container memory limit exceeded in {service}; Linux cgroup kernel killed process via SIGKILL (ExitCode 137) or JVM/Node exhausted heap.",
        "summary": "The {service} pod in deployment #{deployment_id} consumed memory beyond its assigned boundary during startup or payload processing.",
        "remediation": [
            "Raise Kubernetes memory limit in deployment manifest: increase `resources.limits.memory` by 50%.",
            "Configure container ergonomics: `-XX:+UseContainerSupport -XX:MaxRAMPercentage=75.0` or Node `--max-old-space-size`.",
            "Capture memory heap dumps on OOM (`-XX:+HeapDumpOnOutOfMemoryError`) to eliminate leaks or unbounded buffers."
        ]
    },
    "SPRING_BOOT_FLYWAY_MISMATCH": {
        "title": "Flyway Migration Checksum Mismatch",
        "root_cause": "Flyway/Liquibase schema migration validation failure in {service}: an applied SQL migration was altered or failed after deployment.",
        "summary": "Application boot halted because database migration validation detected history drift in version {version}.",
        "remediation": [
            "Run `./mvnw flyway:repair` or inspect `flyway_schema_history` to align schema checksums safely.",
            "Revert local changes to previously executed migration scripts and author a new incremental migration file.",
            "Restart {service} once migration schema history is synchronized."
        ]
    },
    "KUBERNETES_CRASHLOOP_BACKOFF": {
        "title": "Kubernetes CrashLoopBackOff / Pod Failure",
        "root_cause": "Container initialization, probe check, image pull, or scheduling failure in {service} causing Kubernetes pod restarts.",
        "summary": "The {service} pod failed repeatedly during bootstrap, health probes, secret mounting, or image pulling in deployment #{deployment_id}.",
        "remediation": [
            "Inspect previous container stderr and events using `kubectl logs <pod-name> --previous` and `kubectl describe pod <pod-name>`.",
            "Verify mounted Secrets, ConfigMaps, image tags, and `imagePullSecrets`.",
            "Roll back deployment #{deployment_id} to the previous stable release if configuration or startup code regressed."
        ]
    },
    "NGINX_UPSTREAM_REFUSED": {
        "title": "Edge Ingress Upstream Connection Refused",
        "root_cause": "Edge proxy received connection refused (111), 502/503/504, or premature close connecting to upstream {service}.",
        "summary": "Incoming client traffic reached the ingress gateway, but the upstream socket for {service} was unreachable or restarting.",
        "remediation": [
            "Check upstream container/pod readiness with `docker compose ps {service}` or `kubectl get endpoints {service}`.",
            "Verify dynamic DNS resolution in Nginx (`resolver 127.0.0.11 valid=10s ipv6=off;`) to avoid stale IPs.",
            "Tune readiness probe initial delays before routing live ingress traffic."
        ]
    },
    "NODEJS_UNHANDLED_REJECTION": {
        "title": "Node.js Unhandled Promise Rejection",
        "root_cause": "Uncaught exception or unhandled promise rejection in {service}: async socket/request error lacked error handling.",
        "summary": "Node.js microservice {service} faulted or exited abnormally after an unhandled async rejection or undefined dereference.",
        "remediation": [
            "Add `try/catch` guards and Express/Fastify error middleware around failing async handlers.",
            "Register `process.on('unhandledRejection', ...)` with structured telemetry logging.",
            "Configure reconnect backoff and socket timeout limits in downstream client options."
        ]
    },
    "POSTGRESQL_DEADLOCK": {
        "title": "Database Deadlock Conflict",
        "root_cause": "PostgreSQL/MySQL transaction deadlock detected in {service}: concurrent transactions acquired row-level locks in opposing order.",
        "summary": "Two concurrent transactions attempted to lock overlapping records in reverse sequence, triggering automatic deadlock abort.",
        "remediation": [
            "Enforce consistent lock acquisition order across transactions (e.g., `ORDER BY id ASC FOR UPDATE`).",
            "Keep database transactions minimal; move third-party network calls outside `@Transactional` blocks.",
            "Implement bounded retry with backoff on `40P01` / `CannotAcquireLockException`."
        ]
    },
    "AUTHENTICATION_FAILURE": {
        "title": "Authentication / Security Rejection",
        "root_cause": "Repeated authentication or authorization failures detected in {service}: invalid credentials, expired JWT, or missing RBAC scope.",
        "summary": "Requests or integrations presented expired tokens, invalid API keys, or insufficient permissions to {service}.",
        "remediation": [
            "Verify JWT signing secret, clock skew, and token expiration windows across {service} and auth-service.",
            "Rotate expired API keys, database passwords, or OAuth client secrets.",
            "Inspect audit logs for RBAC mismatches or abnormal credential brute-forcing."
        ]
    },
    "SERVICE_CRASH": {
        "title": "Process Fatal Crash / Segfault",
        "root_cause": "Process crashed with fatal signal (SIGSEGV/SIGABRT), nil-pointer panic, or unhandled runtime abort in {service}.",
        "summary": "The main runtime process exited abnormally with fatal termination signals, disrupting availability of {service}.",
        "remediation": [
            "Inspect system core dumps (`coredumpctl info`) and stderr crash backtraces.",
            "Verify native library dependencies, memory safety, and Go/C++ nil/bounds guards.",
            "Restart {service} cleanly and roll back {version} if crashes recur."
        ]
    },
    "NETWORK_CONNECTION_FAILURE": {
        "title": "Network / DNS / TLS Failure",
        "root_cause": "Network socket, DNS lookup (NXDOMAIN), or TLS/SSL certificate validation failed in {service} ({version}).",
        "summary": "Service {service} could not reach an upstream dependency or failed a TLS handshake/DNS lookup.",
        "remediation": [
            "Verify DNS resolution and endpoint reachability from the {service} container/pod (`dig`, `nc -zv`).",
            "Check TLS certificate expiry, CA trust stores, and Kubernetes NetworkPolicies/security groups.",
            "Confirm upstream target ports and timeout budgets before retrying rollout."
        ]
    },
    "CONFIG_FILE_ERROR": {
        "title": "Configuration / Schema Parsing Error",
        "root_cause": "Application configuration parsing or required property validation failed in {service} ({version}).",
        "summary": "Startup or reload of {service} halted because a YAML/JSON/env property or file was malformed or missing.",
        "remediation": [
            "Validate YAML/JSON syntax and mounted ConfigMap/Secret keys for {service}.",
            "Verify all required environment variables are injected in the deployment spec.",
            "Compare recent config changes against the last healthy release #{deployment_id}."
        ]
    },
    "RESOURCE_EXHAUSTION": {
        "title": "Compute / Disk / File-Descriptor Exhaustion",
        "root_cause": "Host or container exhausted CPU CFS quota, disk space (ENOSPC), inodes, thread pool, or open file descriptors (EMFILE) in {service}.",
        "summary": "Runtime capacity limits saturated during workload execution in {service} ({version}), causing degraded responses or write failures.",
        "remediation": [
            "Inspect disk, inode, and file descriptor usage (`df -h`, `df -i`, `ulimit -n`) and prune stale logs/artifacts.",
            "Review CPU throttling, `nofile` limits, and HPA scaling thresholds for {service}.",
            "Right-size container requests/limits and verify backpressure on worker queues."
        ]
    },
    "WARNING_ANOMALY": {
        "title": "Elevated Runtime Warning Anomaly",
        "root_cause": "Non-fatal warning anomaly cluster detected in {service} telemetry signaling retries, lag, or latency degradation.",
        "summary": "Telemetry for {service} ({version}) shows elevated retry, slow-query, deprecation, or latency warning patterns.",
        "remediation": [
            "Inspect correlated WARN logs for retries, consumer lag, or degraded downstream dependencies.",
            "Monitor error budget burn rate and p95 latency trends over the next 15 minutes.",
            "Address warning root cause before traffic spikes amplify into hard failures."
        ]
    },
    "GENERAL_ERROR": {
        "title": "Runtime Exception / General Failure",
        "root_cause": "Unhandled application exception or operational fault recorded in {service} ({version}).",
        "summary": "Service {service} emitted error telemetry indicating an operational fault during execution.",
        "remediation": [
            "Inspect full stack traces around the failing operation in {service} logs.",
            "Correlate failure onset with recent deployments, commits, or config changes.",
            "Verify downstream dependency health and consider rolling back {version} if error rate climbs."
        ]
    },
    "DOCKER_RUNTIME_FAILURE": {
        "title": "Docker Daemon / Build / Container Failure",
        "root_cause": "Docker daemon, Dockerfile build stage, port allocation, image pull, or volume mount failed for {service}.",
        "summary": "Container runtime or image build error interrupted startup/deployment of {service} ({version}).",
        "remediation": [
            "Inspect exited/unhealthy containers with `docker ps -a` and `docker logs --tail 100 {service}`.",
            "Verify port bindings, volume mount paths, `COPY` build-context paths, and `.dockerignore` exclusions.",
            "Check registry authentication (`docker login`) and reproduce locally with `docker build --no-cache .`."
        ]
    },
    "BLACKBOX_PROBE_FAILURE": {
        "title": "Blackbox / Synthetic Probe Failure",
        "root_cause": "External synthetic HTTP, DNS, TCP, TLS, or headless browser probe failed for {service}.",
        "summary": "OpsPilot Blackbox monitoring detected target unavailability, TLS expiry risk, or latency SLA violation on {service}.",
        "remediation": [
            "Verify upstream application health, listener port, and ingress routing for {service}.",
            "Check DNS resolution, firewall rules, and TLS certificate validity/expiration.",
            "Re-run the Blackbox/browser probe once the endpoint responds with HTTP 2xx within SLA."
        ]
    },
    "CI_BUILD_TEST_FAILURE": {
        "title": "CI/CD Build, Typecheck, Dependency or Test Failure",
        "root_cause": "Automated CI/CD build gate failed due to dependency resolution, compilation, lint/typecheck, or unit/integration test failures in {service}.",
        "summary": "Pipeline execution for {service} ({version}) halted at a build or quality-assurance gate.",
        "remediation": [
            "Reproduce the failing step locally (`./mvnw test`, `npx vitest run`, `npx tsc --noEmit`, or `pytest`).",
            "Resolve the first reported compiler, dependency, type, or assertion error before chasing cascading output.",
            "Push the verified fix commit and confirm CI passes cleanly."
        ]
    },
    "CI_PIPELINE_GOVERNANCE_FAILURE": {
        "title": "CI/CD Permission, Merge Conflict or Runner Failure",
        "root_cause": "Workflow governance failure in {service}: missing token permissions/secrets, Git merge conflict, invalid YAML, or runner timeout.",
        "summary": "CI/CD execution halted before build/test logic due to repository permissions, branch conflicts, or runner connectivity.",
        "remediation": [
            "Verify repository secrets and explicit `permissions:` blocks in the workflow YAML.",
            "Resolve any Git merge conflicts locally (`git fetch origin && git merge origin/main`) and re-push.",
            "Check workflow syntax and runner status before re-running the failed job."
        ]
    },
    "SLO_ERROR_BUDGET_BREACH": {
        "title": "SLO / Error Budget Breach",
        "root_cause": "Service Level Objective (SLO) availability or latency objective was breached with elevated error-budget burn rate in {service}.",
        "summary": "Live SLI telemetry for {service} ({version}) violated its configured SLO target or depleted error budget headroom.",
        "remediation": [
            "Inspect SLO breach attribution in Live Operations to link the burn spike to recent deployments or incidents.",
            "Freeze non-critical releases for {service} until burn rate drops below 1.0x.",
            "Mitigate the dominant 5xx or latency regression and confirm recovery across the rolling SLI window."
        ]
    },
    "CAPACITY_COST_ANOMALY": {
        "title": "Capacity Drift / Cloud Cost Anomaly",
        "root_cause": "AWS/cloud spend anomaly, budget threshold breach, or significant over-provisioning detected for {service}.",
        "summary": "FinOps / capacity monitoring flagged abnormal spend, idle resources, or oversized requests for {service}.",
        "remediation": [
            "Review Live Operations → Cost & Capacity for the top anomalous cloud service breakdown.",
            "Verify 7-day p95 CPU/memory headroom before applying right-sizing reductions to {service}.",
            "Clean up idle volumes, snapshots, or unexpected NAT/egress traffic and tighten budget alerts."
        ]
    },
    "METRIC_ANOMALY_SPIKE": {
        "title": "Prometheus Metric / Anomaly Spike",
        "root_cause": "Statistical anomaly detector or Prometheus threshold alert detected a sudden CPU, memory, latency, or error-rate spike in {service}.",
        "summary": "Observed metrics for {service} ({version}) deviated sharply above historical EWMA/z-score baselines.",
        "remediation": [
            "Inspect correlated Prometheus charts and active alert storms around the anomaly onset timestamp.",
            "Correlate against recent deployments or traffic surges and scale replicas/HPA if capacity-bound.",
            "Investigate downstream DB/cache latency and container saturation before error rates escalate."
        ]
    },
}


class OpsPilotAiEngine:
    def __init__(self, models_dir: str = None):
        if models_dir is None:
            models_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")

        self.models_dir = models_dir
        self.champion_path = os.path.join(models_dir, "opspilot_aiops_champion.pt")
        self.onnx_int8_path = os.path.join(models_dir, "opspilot_aiops_champion_int8.onnx")
        self.onnx_fp32_path = os.path.join(models_dir, "opspilot_aiops_champion.onnx")
        self.tokenizer_path = os.path.join(models_dir, "tokenizer.json")
        self.classes_path = os.path.join(models_dir, "classes.json")
        self.calibration_path = os.path.join(models_dir, "calibration.json")
        self.remediation_path = os.path.join(models_dir, "opspilot_remediation_generator.pt")
        self.rem_src_tok_path = os.path.join(models_dir, "remediation_src_tok.json")
        self.rem_tgt_tok_path = os.path.join(models_dir, "remediation_tgt_tok.json")

        self.neural_model = None
        self.onnx_session = None
        self.remediation_model = None
        self.rem_src_tok = None
        self.rem_tgt_tok = None
        self.is_remediation_ready = False
        self.engine_mode = "Unavailable"
        self.tokenizer = None
        self.classes: List[str] = []
        self.cat2idx: Dict[str, int] = {}
        self.idx2cat: Dict[int, str] = {}
        self.temperature = 1.0
        self.is_neural_ready = False
        self.device = str(DEVICE).lower()
        self.warmup_ms = 0.0
        self.model_metadata: Dict[str, Any] = {}

        self._load_neural_model()

    @staticmethod
    def infer_severity(category: str) -> str:
        if not category or category == "UNCLASSIFIED":
            return "UNKNOWN"
        if category == "NORMAL_TELEMETRY":
            return "LOW"
        high_markers = (
            "CRASH", "OOM", "DEADLOCK", "EXHAUSTION", "MISMATCH",
            "HIKARICP", "NETWORK", "REFUSED", "DOCKER", "BLACKBOX",
            "SLO_ERROR", "METRIC_ANOMALY",
        )
        return "HIGH" if any(k in category for k in high_markers) else "MEDIUM"

    @staticmethod
    def _signature(message: str) -> Optional[str]:
        """Strictly unambiguous failure signatures only. Never steal more-specific stack classes or override benign recovery/test logs."""
        lower = message.lower()
        stripped = lower.lstrip()
        # Never force a fault override on explicit recovery, healthy status, or passing unit-test logs.
        if stripped.startswith(("info ", "debug ")) and any(
            k in lower for k in (
                "resolved", "recovered", "unit test passed", "test suite passed",
                "as expected", "previous crashloopbackoff", "0 errors", "0 deadlocks",
                "health check passed", "completed cleanly",
            )
        ):
            return None
        if any(k in lower for k in ("unit test passed", "test suite passed", "as expected")):
            return None
        # Preserve Node.js async rejection & CI workflow contexts from generic network/DB overrides
        if any(k in lower for k in ("unhandledpromiserejection", "unhandledrejection", "node:net", "node:internal")):
            return None
        if any(k in lower for k in ("ci step timed out", "github actions", "gitlab ci", "jenkins pipeline")):
            return None
        if any(k in lower for k in ("cgroup out of memory", "oomkilled", "oom-kill:")):
            return "KUBERNETES_OOM_KILLED"
        if "crashloopbackoff" in lower or "back-off restarting failed container" in lower:
            return "KUBERNETES_CRASHLOOP_BACKOFF"
        if "password authentication failed" in lower or "invalid credentials" in lower:
            return "AUTHENTICATION_FAILURE"
        if "deadlock detected" in lower:
            return "POSTGRESQL_DEADLOCK"
        if ("hikari" in lower or "connection pool" in lower) and any(
            k in lower for k in ("timed out", "timeout", "exhausted", "not available", "failed to initialize")
        ):
            return "SPRING_BOOT_HIKARICP"
        if any(k in lower for k in ("yamlexception", "invalid configuration", "missing required property", "failed to bind properties", "malformed config")):
            return "CONFIG_FILE_ERROR"
        if any(k in lower for k in ("econnrefused", "etimedout", "socket hang up", "dns resolution failed", "no route to host", "tls handshake failed")):
            return "NETWORK_CONNECTION_FAILURE"
        if "merge conflict" in lower or "conflict (content)" in lower:
            return "CI_PIPELINE_GOVERNANCE_FAILURE"
        if "aws cost anomaly" in lower or "billing budget threshold exceeded" in lower:
            return "CAPACITY_COST_ANOMALY"
        if "slo availability breach" in lower or "error budget exhausted" in lower:
            return "SLO_ERROR_BUDGET_BREACH"
        return None

    def _calibrate_prediction(self, message: str, category: str, confidence: float) -> Tuple[str, float]:
        if not message.strip():
            return "UNCLASSIFIED", 0.0
        signature = self._signature(message)
        if signature and category != signature:
            # Zero marks a rule-only override. Never transfer a different class's probability.
            return signature, 0.0
        return category, confidence

    def _load_report(self, name: str):
        try:
            with open(os.path.join(self.models_dir, name), encoding="utf-8") as report:
                return json.load(report)
        except (OSError, ValueError):
            return None

    def _load_neural_model(self):
        cal = self._load_report("calibration.json")
        if isinstance(cal, dict):
            try:
                t = float(cal["temperature"])
                if 0.1 <= t <= 10.0:
                    self.temperature = t
                self.model_metadata["calibration"] = cal
            except (KeyError, TypeError, ValueError):
                pass

        report = self._load_report("evaluation_report.json")
        if isinstance(report, dict):
            try:
                accuracy = float(report["accuracy"])
                macro_f1 = float(report["macro avg"]["f1-score"])
                samples = int(report["weighted avg"]["support"])
                if 0 <= accuracy <= 1 and 0 <= macro_f1 <= 1 and samples > 0:
                    self.model_metadata.update(
                        test_accuracy=round(accuracy * 100, 2),
                        macro_f1=round(macro_f1 * 100, 2),
                        test_samples=samples,
                    )
            except (KeyError, TypeError, ValueError, OverflowError):
                pass
            for key in ("dataset_stats", "baseline_comparison", "ood_benchmark", "calibration"):
                if key in report:
                    self.model_metadata[key] = report[key]

        benchmark = self._load_report("onnx_benchmark_report.json")
        if isinstance(benchmark, dict):
            self.model_metadata["benchmark"] = benchmark

        rem_report = self._load_report("remediation_report.json")
        if isinstance(rem_report, dict):
            self.model_metadata["remediation_report"] = rem_report

        audits = self._load_report("retraining_audit_log.json")
        if isinstance(audits, list) and audits:
            self.model_metadata["last_retrain"] = audits[-1]

        try:
            self._load_classifier()
        except Exception as exc:
            print(f"Classifier unavailable: {type(exc).__name__}")
        # Decoupled: generator failure cannot disable classification
        try:
            self._load_remediation()
        except Exception as exc:
            self.remediation_model = None
            print(f"Remediation generator unavailable: {type(exc).__name__}")

    def _load_classifier(self):
        with open(self.classes_path, encoding="utf-8") as f:
            data = json.load(f)
        classes = data["classes"]
        if not classes or data["cat2idx"] != {name: i for i, name in enumerate(classes)}:
            raise ValueError("Inconsistent class map")
        self.tokenizer = LogTokenizer.load(self.tokenizer_path)
        self.classes = classes
        self.cat2idx = data["cat2idx"]
        self.idx2cat = dict(enumerate(classes))
        probe = self.tokenizer.encode_batch(["INFO service started", "ERROR deadlock detected"], max_len=64)

        if ONNX_AVAILABLE:
            for path, mode in [(self.onnx_int8_path, "ONNX-INT8"), (self.onnx_fp32_path, "ONNX-FP32")]:
                if not os.path.isfile(path):
                    continue
                try:
                    options = ort.SessionOptions()
                    options.intra_op_num_threads = min(4, max(1, os.cpu_count() or 2))
                    options.inter_op_num_threads = 1
                    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                    session = ort.InferenceSession(path, sess_options=options, providers=["CPUExecutionProvider"])
                    start = time.perf_counter()
                    self._onnx_logits(session, probe)
                    self.warmup_ms = round((time.perf_counter() - start) * 1000, 2)
                    self.onnx_session = session
                    self.engine_mode = mode
                    self.is_neural_ready = True
                    break
                except Exception as exc:
                    print(f"{mode} unavailable: {type(exc).__name__}")

        if os.path.isfile(self.champion_path):
            try:
                model = OptimizedLogTransformer(
                    vocab_size=len(self.tokenizer.word2idx),
                    num_classes=len(classes),
                    d_model=256,
                    nhead=8,
                    dim_feedforward=512,
                    dropout=0.0,
                )
                model.load_state_dict(torch.load(self.champion_path, map_location=DEVICE, weights_only=True))
                model.to(DEVICE).eval()
                if self.onnx_session is None:
                    start = time.perf_counter()
                    with torch.no_grad():
                        self._torch_logits(model, probe)
                    self.warmup_ms = round((time.perf_counter() - start) * 1000, 2)
                    self.engine_mode = f"PyTorch-{self.device.upper()}"
                    self.is_neural_ready = True
                self.neural_model = model
            except Exception as exc:
                print(f"PyTorch classifier unavailable: {type(exc).__name__}")

    def _onnx_logits(self, session, sequences):
        logits = session.run(None, {"input_ids": np.asarray(sequences, dtype=np.int64)})[0]
        if logits.shape != (len(sequences), len(self.classes)) or not np.isfinite(logits).all():
            raise ValueError("Invalid ONNX classifier output")
        return logits

    def _torch_logits(self, model, sequences):
        logits = model(torch.tensor(sequences, dtype=torch.long, device=DEVICE))
        if logits.shape != (len(sequences), len(self.classes)) or not torch.isfinite(logits).all():
            raise ValueError("Invalid PyTorch classifier output")
        return logits

    def _load_remediation(self):
        if not all(os.path.isfile(path) for path in (self.remediation_path, self.rem_src_tok_path, self.rem_tgt_tok_path)):
            return
        with open(self.rem_src_tok_path, encoding="utf-8") as f:
            self.rem_src_tok = SeqTokenizer.from_word2idx(json.load(f), max_vocab=4000)
        with open(self.rem_tgt_tok_path, encoding="utf-8") as f:
            self.rem_tgt_tok = SeqTokenizer.from_word2idx(json.load(f), max_vocab=6000)
        model = AIOpsSeq2SeqTransformer(
            src_vocab=len(self.rem_src_tok.word2idx),
            tgt_vocab=len(self.rem_tgt_tok.word2idx),
            d_model=128,
            nhead=4,
            num_layers=2,
        )
        model.load_state_dict(torch.load(self.remediation_path, map_location=DEVICE, weights_only=True))
        self.remediation_model = model.to(DEVICE).eval()
        self.is_remediation_ready = True

    @torch.no_grad()
    def generate_remediation_neural(self, category: str, service: str, error_msg: str, max_steps: int = 105) -> Optional[str]:
        """Generates a 3-step remediation plan via Model 2 (Seq2Seq Transformer) with quality gating."""
        if not self.is_remediation_ready or not self.remediation_model or not self.rem_src_tok or not self.rem_tgt_tok:
            return None
        prompt_src = f"Anomaly: {category} | Service: {service or 'service'} | Error: {(error_msg or '')[:70]}"
        src_ids = torch.tensor(
            [self.rem_src_tok.encode(prompt_src, max_len=48, add_bos_eos=False)],
            dtype=torch.long,
            device=DEVICE,
        )
        bos = self.rem_tgt_tok.word2idx["<BOS>"]
        eos = self.rem_tgt_tok.word2idx["<EOS>"]
        unk = self.rem_tgt_tok.word2idx["<UNK>"]
        tgt_ids = [bos]
        repeat_run = 0
        for _ in range(max_steps):
            tgt_tensor = torch.tensor([tgt_ids], dtype=torch.long, device=DEVICE)
            logits = self.remediation_model(src_ids, tgt_tensor)
            next_id = int(logits[0, -1].argmax(dim=-1).item())
            if next_id == eos:
                break
            if next_id == unk:
                return None
            if len(tgt_ids) >= 2 and next_id == tgt_ids[-1]:
                repeat_run += 1
                if repeat_run >= 4:
                    return None
            else:
                repeat_run = 0
            tgt_ids.append(next_id)
        decoded = self.rem_tgt_tok.decode(tgt_ids).strip()
        if len(decoded) < 40 or ("1." in decoded and "2." not in decoded):
            return None
        return decoded

    @torch.no_grad()
    def classify_logs_batch(self, messages: List[str]) -> List[Tuple[str, float]]:
        """Runs calibrated native batched ONNX INT8 / PyTorch neural inference."""
        if not messages:
            return []
        if not self.is_neural_ready or not self.tokenizer:
            return [("UNCLASSIFIED", 0.0) for _ in messages]

        seqs = self.tokenizer.encode_batch(messages, max_len=64)
        inv_temp = 1.0 / max(self.temperature, 1e-3)

        if self.onnx_session is not None and ONNX_AVAILABLE:
            try:
                logits = self._onnx_logits(self.onnx_session, seqs) * inv_temp
                exp_logits = np.exp(logits - np.max(logits, axis=-1, keepdims=True))
                probs = exp_logits / np.sum(exp_logits, axis=-1, keepdims=True)
                pred_idxs = np.argmax(probs, axis=-1)
                return [
                    self._calibrate_prediction(
                        messages[row_idx],
                        self.idx2cat.get(int(pred_idx), "UNCLASSIFIED"),
                        float(probs[row_idx, int(pred_idx)]),
                    )
                    for row_idx, pred_idx in enumerate(pred_idxs)
                ]
            except Exception:
                self.onnx_session = None
                self.is_neural_ready = self.neural_model is not None
                self.engine_mode = f"PyTorch-{self.device.upper()}" if self.is_neural_ready else "Unavailable"

        if self.neural_model is not None:
            try:
                logits = self._torch_logits(self.neural_model, seqs) * inv_temp
            except (RuntimeError, ValueError, IndexError):
                self.is_neural_ready = False
                self.engine_mode = "Unavailable"
                return [("UNCLASSIFIED", 0.0) for _ in messages]
            probs = F.softmax(logits, dim=-1)
            confs, pred_idxs = probs.max(dim=-1)
            return [
                self._calibrate_prediction(
                    messages[row_idx],
                    self.idx2cat.get(int(pred_idxs[row_idx].item()), "UNCLASSIFIED"),
                    float(confs[row_idx].item()),
                )
                for row_idx in range(len(messages))
            ]

        return [("UNCLASSIFIED", 0.0) for _ in messages]

    @torch.no_grad()
    def classify_log_neural(self, message: str) -> Tuple[str, float]:
        return self.classify_logs_batch([message or ""])[0]

    @staticmethod
    def _format_conf_pct(conf: float) -> str:
        return "rule signature override" if conf <= 0.0 else f"{conf * 100:.1f}%"

    def compute_drift(self, samples: List[str]) -> Dict[str, Any]:
        """Computes Out-Of-Vocabulary (OOV) rate, calibrated mean confidence, and drift status."""
        cleaned = [s for s in (samples or []) if s and s.strip()]
        if not cleaned or not self.is_neural_ready:
            return {
                "sample_count": len(cleaned),
                "vocab_size": len(self.tokenizer.word2idx) if self.tokenizer else 0,
                "total_tokens": 0,
                "oov_tokens": 0,
                "oov_rate_pct": 0.0,
                "avg_confidence_pct": 0.0,
                "drift_status": "INSUFFICIENT_DATA" if not cleaned else "OFFLINE",
                "recommendation": "Provide log samples." if not cleaned else "Restore the classifier before assessing drift.",
            }

        unk_id = self.tokenizer.word2idx.get("<UNK>", 1)
        special = {
            self.tokenizer.word2idx.get("<PAD>", 0),
            self.tokenizer.word2idx.get("<CLS>", 2),
            self.tokenizer.word2idx.get("<SEP>", 3),
        }

        total_tokens = 0
        oov_tokens = 0
        for s in cleaned[:200]:
            ids = [tid for tid in self.tokenizer.encode(s, max_len=64) if tid not in special]
            total_tokens += len(ids)
            oov_tokens += sum(1 for tid in ids if tid == unk_id)

        preds = self.classify_logs_batch(cleaned[:200])
        neural_confs = [conf for _, conf in preds if conf > 0.0]
        avg_conf = (sum(neural_confs) / max(len(neural_confs), 1)) * 100.0 if neural_confs else 0.0
        oov_pct = (oov_tokens / max(total_tokens, 1)) * 100.0

        if oov_pct >= 18.0 or (neural_confs and avg_conf < 68.0):
            drift_status = "DRIFT_DETECTED"
            recommendation = "Elevated unknown tokens or low calibrated confidence detected; run retrain_job.py with fresh telemetry."
        elif oov_pct >= 8.0 or (neural_confs and avg_conf < 82.0):
            drift_status = "WATCH"
            recommendation = "Moderate token shift observed; monitor OOV rate before scheduling adaptation."
        else:
            drift_status = "STABLE"
            recommendation = "Vocabulary coverage and calibrated prediction confidence remain healthy."

        return {
            "sample_count": len(cleaned[:200]),
            "vocab_size": len(self.tokenizer.word2idx),
            "total_tokens": total_tokens,
            "oov_tokens": oov_tokens,
            "oov_rate_pct": round(oov_pct, 2),
            "avg_confidence_pct": round(avg_conf, 2),
            "drift_status": drift_status,
            "recommendation": recommendation,
        }

    def get_capabilities(self) -> Dict[str, Any]:
        return {
            "ready": self.is_neural_ready,
            "remediation_ready": self.is_remediation_ready,
            "engine_mode": self.engine_mode,
            "tokenizer_version": getattr(self.tokenizer, "version", 0) if self.tokenizer else 0,
            "temperature": self.temperature,
            "classes_count": len(self.classes),
            "classes": self.classes,
            "feature_map": FEATURE_MODEL_MAP,
        }

    def get_metrics_snapshot(self) -> Dict[str, Any]:
        report = self._load_report("evaluation_report.json")
        per_class = {}
        if isinstance(report, dict) and self.is_neural_ready:
            for name in self.classes:
                row = report.get(name)
                score = row.get("f1-score") if isinstance(row, dict) else None
                if isinstance(score, (int, float)) and 0 <= score <= 1:
                    per_class[name] = round(score * 100, 2)
        return {
            "engine_mode": self.engine_mode,
            "ready": self.is_neural_ready,
            "remediation_ready": self.is_remediation_ready,
            "vocab_size": len(self.tokenizer.word2idx) if self.tokenizer else 0,
            "tokenizer_version": getattr(self.tokenizer, "version", 0) if self.tokenizer else 0,
            "temperature": self.temperature,
            "classes": len(self.classes),
            "warmup_ms": self.warmup_ms,
            "test_accuracy": self.model_metadata.get("test_accuracy") if self.is_neural_ready else None,
            "macro_f1": self.model_metadata.get("macro_f1") if self.is_neural_ready else None,
            "test_samples": self.model_metadata.get("test_samples", 0),
            "per_class_f1": per_class,
            "dataset_stats": self.model_metadata.get("dataset_stats", {}),
            "baseline_comparison": self.model_metadata.get("baseline_comparison", {}),
            "calibration": self.model_metadata.get("calibration", {}),
            "ood_benchmark": self.model_metadata.get("ood_benchmark", {}),
            "remediation_report": self.model_metadata.get("remediation_report", {}),
            "benchmark": self.model_metadata.get("benchmark", {}),
            "last_retrain": self.model_metadata.get("last_retrain"),
        }

    def diagnose(self, req: DiagnosisRequest) -> DiagnosisResponse:
        start_time = time.time()
        deployment_id = req.deploymentId or 0
        service = req.projectName or "unknown-service"
        version = req.version or "v1.0.0"
        logs = [entry for entry in req.errorLogs if entry.message.strip()][:25]
        ctx = {"service": service, "version": version, "deployment_id": deployment_id}

        if not logs:
            elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
            return DiagnosisResponse(
                query=req.prompt or f"Diagnose deployment #{deployment_id}",
                rootCause=f"No error logs recorded for {service} in deployment #{deployment_id}.",
                confidence="No error events in window",
                summary=f"No error or warning events were provided for deployment #{deployment_id} ({version}). Health cannot be confirmed from empty log windows alone.",
                suggestedRemediation="Verify log ingestion, live metrics, and pod readiness probes if issues persist.",
                correlatedDeploymentId=deployment_id if deployment_id > 0 else None,
                correlatedDeploymentVersion=version,
                engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
                inferenceLatencyMs=elapsed_ms,
            )

        neural_preds = self.classify_logs_batch([entry.message for entry in logs])
        anom_preds = [
            (logs[i].message, cat, conf)
            for i, (cat, conf) in enumerate(neural_preds)
            if cat not in ("NORMAL_TELEMETRY", "UNCLASSIFIED")
        ]

        if not anom_preds and not self.is_neural_ready:
            elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
            return DiagnosisResponse(
                query=req.prompt or f"Diagnose deployment #{deployment_id}",
                rootCause=f"Classifier unavailable; inspect correlated log: {logs[0].message[:160]}",
                confidence="Offline (UNCLASSIFIED)",
                summary=f"Deployment #{deployment_id} ({service} {version}) captured {len(logs)} log(s), but the neural classifier is unavailable.",
                suggestedRemediation="1. Restore ai-service model artifacts.\n2. Inspect the deployment logs directly.",
                correlatedDeploymentId=deployment_id if deployment_id > 0 else None,
                correlatedDeploymentVersion=version,
                engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
                inferenceLatencyMs=elapsed_ms,
            )

        if not anom_preds:
            return DiagnosisResponse(
                query=req.prompt or f"Diagnose deployment #{deployment_id}",
                rootCause="No fault identified in the supplied log sample.",
                confidence="No matching fault",
                summary=f"No fault was identified in {len(logs)} sampled log(s) for {service} ({version}).",
                suggestedRemediation="Check rollout metrics and readiness probes before drawing a health conclusion.",
                correlatedDeploymentId=deployment_id if deployment_id > 0 else None,
                correlatedDeploymentVersion=version,
                engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
                inferenceLatencyMs=int((time.time() - start_time) * 1000),
            )

        # A signature-only match carries no model probability.
        top_msg, dominant_cat, dominant_conf = max(anom_preds, key=lambda item: (item[2] == 0, item[2]))

        knowledge = CATEGORY_TAXONOMY.get(dominant_cat)
        if knowledge:
            root_cause = knowledge["root_cause"].format(**ctx)
            summary = knowledge["summary"].format(**ctx)
            remediation_steps = [r.format(**ctx) for r in knowledge["remediation"]]
            remediation = "\n".join(f"{i+1}. {step}" for i, step in enumerate(remediation_steps))
            if dominant_conf <= 0.0:
                confidence = f"Signature rule matched {dominant_cat} across {len(logs)} log(s)"
            else:
                pct = round(dominant_conf * 100, 1)
                band = "High" if pct >= 80 else ("Medium" if pct >= 55 else "Low")
                confidence = f"{band} ({pct}%) — Calibrated Transformer classified {dominant_cat} ({len(logs)} log(s))"
        else:
            neural_rem = self.generate_remediation_neural(dominant_cat, service, top_msg[:140])
            root_cause = f"Correlated runtime event in {service}: {top_msg[:140]}"
            summary = f"Deployment #{deployment_id} ({service} {version}) recorded {len(logs)} log(s) classified as {dominant_cat}."
            remediation = neural_rem or (
                f"1. Review recent commit diffs for {service} {version}.\n"
                f"2. Inspect detailed stack traces in {service} container logs.\n"
                f"3. Check live metrics, probes, and rollback options if error rate rises."
            )
            confidence = f"Calibrated ({self._format_conf_pct(dominant_conf)}) — {dominant_cat}"

        elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
        return DiagnosisResponse(
            query=req.prompt or f"Diagnose deployment #{deployment_id}",
            rootCause=root_cause,
            confidence=confidence,
            summary=summary,
            suggestedRemediation=remediation,
            correlatedDeploymentId=deployment_id if deployment_id > 0 else None,
            correlatedDeploymentVersion=version,
            engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
            inferenceLatencyMs=elapsed_ms,
        )

    def assess_risk(self, req: RiskAssessmentRequest) -> RiskAssessmentResponse:
        """Scores deployment/operational risk by combining calibrated log classification and platform signals."""
        start_time = time.time()
        score = 0
        signals: List[str] = []
        recommendations: List[str] = []
        dominant_cat = "UNCLASSIFIED"
        logs = [message for message in req.logs if message.strip()][:40]
        preds = self.classify_logs_batch(logs)
        classified = [(cat, conf) for cat, conf in preds if cat != "UNCLASSIFIED"]
        if classified:
            faults = [(cat, conf) for cat, conf in classified if cat != "NORMAL_TELEMETRY"]
            high_count = sum(self.infer_severity(cat) == "HIGH" for cat, _ in faults)
            med_count = len(faults) - high_count
            dominant_cat = max(
                faults, default=("NORMAL_TELEMETRY", 0.0),
                key=lambda item: (self.infer_severity(item[0]) == "HIGH", item[1] == 0, item[1]),
            )[0]
            if high_count > 0:
                add = min(40, high_count * 12)
                score += add
                signals.append(f"{high_count} HIGH-severity fault signal(s) detected (dominant: {dominant_cat})")
            if med_count > 0:
                add = min(20, med_count * 5)
                score += add
                signals.append(f"{med_count} MEDIUM-severity warning/error signal(s) detected")

        if logs and not classified:
            signals.append("Log classification unavailable")
            recommendations.append("Review the logs directly before making a release decision.")

        if req.openIncidents > 0:
            score += min(25, req.openIncidents * 12)
            signals.append(f"{req.openIncidents} active open incident(s)")
            recommendations.append("Resolve or stabilize open incidents before promoting new releases.")
        if req.activeAlerts > 0:
            score += min(15, req.activeAlerts * 4)
            signals.append(f"{req.activeAlerts} firing alert(s)")
        if req.recentFailedPipelines > 0:
            score += min(15, req.recentFailedPipelines * 7)
            signals.append(f"{req.recentFailedPipelines} recent failed CI/CD pipeline run(s)")
            recommendations.append("Verify failing CI/CD checks before rolling out to production.")
        if req.sloBurnRate >= 1.5:
            score += min(25, int(req.sloBurnRate * 5))
            signals.append(f"Elevated SLO burn rate: {req.sloBurnRate:.1f}x")
            recommendations.append("Freeze non-critical deployments while SLO error budget is burning rapidly.")
        if req.costDeltaPct >= 25.0:
            score += min(12, int(req.costDeltaPct / 10))
            signals.append(f"Cloud cost delta +{req.costDeltaPct:.1f}% above baseline")
            recommendations.append("Review AWS cost anomaly & right-sizing recommendations in Live Operations.")
        if req.filesChanged >= 30:
            score += min(10, int(req.filesChanged / 15))
            signals.append(f"Large change surface ({req.filesChanged} files modified)")

        score = max(0, min(100, score))
        if score >= 75:
            level = "CRITICAL"
            recommendations.append("Hold rollout and trigger canary verification or rollback plan.")
        elif score >= 50:
            level = "HIGH"
            recommendations.append("Use progressive canary rollout with strict error-rate monitoring.")
        elif score >= 25:
            level = "MEDIUM"
            recommendations.append("Monitor logs, probes, and SLO burn closely for 15 minutes post-deploy.")
        elif not classified and (logs or not req.model_fields_set.intersection({
            "openIncidents", "activeAlerts", "recentFailedPipelines", "sloBurnRate", "costDeltaPct", "filesChanged",
        })):
            level = "UNKNOWN"
            if not recommendations:
                recommendations.append("Provide recent logs or operational metrics to assess risk.")
        else:
            level = "LOW"
            if not recommendations:
                recommendations.append("Operational signals are within healthy baseline thresholds.")

        if dominant_cat in CATEGORY_TAXONOMY:
            tip = CATEGORY_TAXONOMY[dominant_cat]["remediation"][0].format(
                service=req.projectName or "service",
                version=req.version or "latest",
                deployment_id=0,
            )
            recommendations.insert(0, tip)

        elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
        return RiskAssessmentResponse(
            projectName=req.projectName or "service",
            version=req.version or "latest",
            environment=req.environment or "production",
            riskScore=score,
            riskLevel=level,
            dominantCategory=dominant_cat,
            topSignals=signals[:6],
            recommendations=recommendations[:4],
            engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
            inferenceLatencyMs=elapsed_ms,
        )

    @staticmethod
    def _strip_gh_timestamp(line: str) -> str:
        return re.sub(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s*", "", line).strip()

    def _extract_pipeline_error_context(self, raw_logs: str) -> Tuple[str, List[str]]:
        current_step = "Workflow Execution"
        failed_step = current_step
        error_lines: List[str] = []

        error_pattern = re.compile(
            r"(##\[error\]|fatal:|error[:\s]|exception|failed|npm err!|traceback|assertionerror|"
            r"exit code [1-9]|process completed with exit code [1-9]|cannot find symbol|error ts\d+|"
            r"conflict \(content\)|permission denied|401 unauthorized|403 forbidden|timed out)",
            re.IGNORECASE,
        )

        for raw in (raw_logs or "").splitlines():
            clean = self._strip_gh_timestamp(raw)
            if not clean:
                continue

            if clean.startswith("--- Log File:") and clean.endswith("---"):
                section = clean.replace("--- Log File:", "").replace("---", "").strip()
                if section:
                    current_step = section.rsplit("/", 1)[-1].replace(".txt", "")
                continue

            if clean.startswith("##[group]"):
                grp = clean[len("##[group]"):].strip()
                if grp:
                    current_step = grp
                continue

            step_fail_match = re.search(r"(?:##\[error\]\s*)?Step failed:\s*(.+?)(?:\s*\(conclusion=.*\))?$", clean, re.IGNORECASE)
            if step_fail_match:
                extracted_step = step_fail_match.group(1).strip()
                if extracted_step:
                    current_step = extracted_step
                    failed_step = extracted_step

            if error_pattern.search(clean):
                if failed_step == "Workflow Execution" or current_step != "Workflow Execution":
                    failed_step = current_step
                normalized = re.sub(r"^##\[error\]\s*", "", clean).strip()
                if normalized and normalized not in error_lines:
                    error_lines.append(normalized)
                if len(error_lines) >= 12:
                    break

        if not error_lines and raw_logs:
            tail = [self._strip_gh_timestamp(l) for l in raw_logs.splitlines() if l.strip()]
            error_lines = tail[-3:]

        return failed_step, error_lines

    def analyze_pipeline(self, req: PipelineAnalysisRequest) -> PipelineAnalysisResponse:
        """Analyzes CI/CD / GitHub Actions / Git failure logs using structured parsing + 22-class neural model."""
        start_time = time.time()
        project = req.projectName or "repository"
        workflow = req.workflowName or "CI/CD Workflow"
        branch = req.branch or "main"
        sha = (req.commitSha or "")[:7] or "HEAD"
        commit_msg = (req.commitMessage or "").splitlines()[0][:120] if req.commitMessage else "recent commit"
        logs = req.logs or ""

        failed_step, error_lines = self._extract_pipeline_error_context(logs)
        snippet = error_lines[0][:220] if error_lines else (
            f"Exit code {req.exitCode}" if req.exitCode and req.exitCode != 0 else f"Status {req.status}"
        )
        combined_error_text = "\n".join(error_lines) if error_lines else logs[-1000:]

        # 1. Run calibrated 22-class neural classification on extracted error lines
        candidate_lines = [line for line in (error_lines[:6] or [combined_error_text[:240]]) if line]
        neural_cat, neural_conf = ("NORMAL_TELEMETRY", 0.0)
        for c, p in self.classify_logs_batch(candidate_lines):
            if c not in ("NORMAL_TELEMETRY", "UNCLASSIFIED"):
                if neural_cat == "NORMAL_TELEMETRY" or (p == 0.0 and neural_conf > 0.0) or p > neural_conf:
                    neural_cat, neural_conf = c, p

        # 2. Match fine-grained CI/CD sub-category taxonomy
        match_corpus = f"{failed_step}\n{combined_error_text}"
        matched_rule = None
        for rule in CICD_FAILURE_TAXONOMY:
            if any(re.search(pat, match_corpus, re.IGNORECASE) for pat in rule["patterns"]):
                matched_rule = rule
                break

        if matched_rule is None and failed_step:
            step_lower = failed_step.lower()
            step_inferred_cat = None
            if any(k in step_lower for k in ["test", "vitest", "pytest", "jest", "junit", "surefire"]):
                step_inferred_cat = "TEST_FAILURE"
            elif any(k in step_lower for k in ["docker", "container", "buildx"]):
                step_inferred_cat = "DOCKER_BUILD_FAILURE"
            elif any(k in step_lower for k in ["lint", "typecheck", "tsc", "eslint", "oxlint"]):
                step_inferred_cat = "LINT_TYPECHECK_ERROR"
            elif any(k in step_lower for k in ["install", "dependencies", "npm ci", "pip", "restore"]):
                step_inferred_cat = "DEPENDENCY_RESOLUTION_ERROR"
            elif any(k in step_lower for k in ["build", "compile", "package", "maven", "gradle"]):
                step_inferred_cat = "BUILD_COMPILE_ERROR"
            if step_inferred_cat:
                matched_rule = next((r for r in CICD_FAILURE_TAXONOMY if r["category"] == step_inferred_cat), None)

        if neural_cat in CATEGORY_TAXONOMY and (neural_conf >= 0.70 or neural_conf == 0.0) and matched_rule is None:
            info = CATEGORY_TAXONOMY[neural_cat]
            ctx = {"service": project, "version": sha, "deployment_id": req.runId or 0}
            how = f"During **{workflow}** (`{branch}` @ `{sha}`), step **{failed_step}** hit `{info['title']}`: " + info["root_cause"].format(**ctx)
            rectify = "\n".join(f"{i+1}. {r.format(**ctx)}" for i, r in enumerate(info["remediation"]))
            error_category = neural_cat
            conf_label = f"Neural ({self._format_conf_pct(neural_conf)}) — {neural_cat}"
        elif matched_rule is not None:
            fmt = {"branch": branch, "step": failed_step, "snippet": snippet, "sha": sha, "commit_msg": commit_msg}
            how = matched_rule["how"].format(**fmt)
            rectify = "\n".join(f"{i+1}. {step.format(**fmt)}" for i, step in enumerate(matched_rule["rectify"]))
            error_category = matched_rule["category"]
            if neural_cat not in ("NORMAL_TELEMETRY", "UNCLASSIFIED"):
                conf_label = f"CI/CD Pattern + Neural {neural_cat} ({self._format_conf_pct(neural_conf)})"
            else:
                conf_label = "CI/CD Structured Log Pattern"
        else:
            error_category = neural_cat if neural_cat not in ("NORMAL_TELEMETRY", "UNCLASSIFIED") else "PIPELINE_EXECUTION_FAILURE"
            exit_note = f" with exit code `{req.exitCode}`" if req.exitCode not in (None, 0) else ""
            how = (
                f"Workflow **{workflow}** for **{project}** failed on branch `{branch}` (commit `{sha}`: \"{commit_msg}\") "
                f"during **{failed_step}**{exit_note}. Captured error output: `{snippet}`."
            )
            neural_rem = self.generate_remediation_neural(error_category, project, snippet)
            rectify = neural_rem or (
                f"1. Inspect the failing step **{failed_step}** in the execution logs around `{snippet[:80]}`.\n"
                f"2. Reproduce the step locally against commit `{sha}` on branch `{branch}`.\n"
                f"3. Verify environment secrets, runner dependencies, and push a fix commit to re-trigger `{workflow}`."
            )
            conf_label = f"Log Signal Analysis ({self._format_conf_pct(neural_conf)})"

        summary = f"[{error_category}] {workflow} failed in {failed_step} on {branch} ({sha}): {snippet[:140]}"
        elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
        return PipelineAnalysisResponse(
            runId=req.runId,
            errorCategory=error_category,
            failedStep=failed_step,
            errorSnippet=snippet,
            howItOccurred=how,
            howToRectify=rectify,
            summary=summary,
            confidence=conf_label,
            engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
            inferenceLatencyMs=elapsed_ms,
        )

    def analyze_error(self, req: ErrorAnalysisRequest) -> ErrorAnalysisResponse:
        """Unified cross-tool error root-cause & rescue analysis powered by the 22-class neural model."""
        start_time = time.time()
        raw_tool = (req.tool or "SYSTEM").strip().upper()
        service = (req.projectName or req.resourceName or "service").strip()
        summary_input = " | ".join(p for p in [req.title, req.message, req.logs] if p and p.strip())

        if raw_tool in {"GITHUB_ACTIONS", "JENKINS", "GITLAB_CI", "CI_CD", "PIPELINE", "PULL_REQUEST"}:
            pipe_res = self.analyze_pipeline(PipelineAnalysisRequest(
                projectName=service,
                workflowName=req.resourceName or req.title or "CI/CD Workflow",
                provider=raw_tool,
                logs=summary_input,
            ))
            return ErrorAnalysisResponse(
                tool=raw_tool,
                errorCategory=pipe_res.errorCategory,
                howItOccurred=pipe_res.howItOccurred,
                howToRectify=pipe_res.howToRectify,
                summary=pipe_res.summary,
                confidence=pipe_res.confidence,
                engineModel=pipe_res.engineModel,
                inferenceLatencyMs=pipe_res.inferenceLatencyMs,
            )

        lower_signal = summary_input.lower()
        has_slo_terms = raw_tool == "SLO" or any(
            kw in lower_signal
            for kw in ("slo", "error budget", "error-budget", "burn rate", "burn-rate", "availability breach", "latency breach", "availability target", "latency target", "sli")
        )
        has_cost_terms = any(
            kw in lower_signal
            for kw in ("cost", "billing", "spend", "budget", "right-sizing", "rightsizing", "aws ec2", "invoice", "usd", "$")
        ) or "COST" in raw_tool or "CAPACITY" in raw_tool

        lines = [l.strip() for l in summary_input.splitlines() if l.strip()]
        candidate_lines = [line for line in (lines[:10] or ([summary_input[:300]] if summary_input else [])) if line]
        best_cat, best_conf = "UNCLASSIFIED", 0.0
        for cat, conf in self.classify_logs_batch(candidate_lines):
            if cat in ("NORMAL_TELEMETRY", "UNCLASSIFIED"):
                continue
            if cat == "SLO_ERROR_BUDGET_BREACH" and not has_slo_terms:
                continue
            if cat == "CAPACITY_COST_ANOMALY" and not has_cost_terms:
                continue
            if best_cat == "UNCLASSIFIED" or (conf == 0.0 and best_conf > 0.0) or conf > best_conf:
                best_cat, best_conf = cat, conf

        if best_cat in CATEGORY_TAXONOMY and (best_conf >= 0.45 or best_conf == 0.0):
            info = CATEGORY_TAXONOMY[best_cat]
            ctx = {"service": service, "version": req.resourceName or "active", "deployment_id": 0}
            how = info["root_cause"].format(**ctx)
            if req.message:
                cleaned_msg = req.message.strip()
                if len(cleaned_msg) > 280:
                    cut = cleaned_msg[:280].rsplit(" ", 1)[0].rstrip(" ,;:-")
                    cleaned_msg = f"{cut or cleaned_msg[:280]}…"
                how = f"{how} Reported signal: `{cleaned_msg}`."
            rectify = "\n".join(f"{i + 1}. {step.format(**ctx)}" for i, step in enumerate(info["remediation"]))
            category = best_cat
            conf_label = f"Neural ({self._format_conf_pct(best_conf)}) — {raw_tool} Diagnostics"
        else:
            category = f"{raw_tool}_ERROR"
            detail = (req.message or req.title or "Unexpected operational error").strip()[:220]
            tool_guides = {
                "KUBE": (
                    f"Kubernetes workload in **{service}** emitted an operational error: `{detail}`.",
                    "1. Inspect pod events & restart reason with `kubectl describe pod <pod>`.\n"
                    "2. Stream container stderr logs (`kubectl logs <pod> --previous`).\n"
                    "3. Verify ConfigMaps, Secrets, and resource limits before rolling out again.",
                ),
                "DOCKER": (
                    f"Docker container runtime alert for **{service}**: `{detail}`.",
                    "1. Check exited/unhealthy containers with `docker ps -a` and `docker logs --tail 100 <container>`.\n"
                    "2. Verify port bindings, mounted volumes, and environment variables.\n"
                    "3. Recreate the container cleanly after fixing the startup fault.",
                ),
                "BLACKBOX": (
                    f"External endpoint probe failed for **{service}**: `{detail}`.",
                    "1. Verify upstream application health and open listener port on the target host.\n"
                    "2. Check DNS resolution, TLS certificate expiry, and firewall/ingress rules.\n"
                    "3. Re-run Blackbox probe once upstream responds with HTTP 2xx.",
                ),
                "PROBE": (
                    f"External endpoint probe failed for **{service}**: `{detail}`.",
                    "1. Verify upstream application health and open listener port on the target host.\n"
                    "2. Check DNS resolution, TLS certificate expiry, and firewall/ingress rules.\n"
                    "3. Re-run probe once upstream responds with HTTP 2xx.",
                ),
                "SLO": (
                    f"SLO objective / error-budget alert triggered for **{service}**: `{detail}`.",
                    "1. Inspect SLO breach attribution in Live Operations.\n"
                    "2. Correlate the burn spike with recent deployments or incidents.\n"
                    "3. Pause non-critical releases until error-budget burn normalizes.",
                ),
                "COST": (
                    f"Capacity / cloud billing anomaly for **{service}**: `{detail}`.",
                    "1. Review AWS cost breakdown by service in Live Operations.\n"
                    "2. Validate 7-day p95 CPU/memory usage before right-sizing.\n"
                    "3. Remove idle volumes/resources and tune budget alerts.",
                ),
                "DEPLOY": (
                    f"Deployment failure detected for **{service}**: `{detail}`.",
                    "1. Compare deployment logs and recent commits around this release window.\n"
                    "2. Check container startup readiness and database schema compatibility.\n"
                    "3. Roll back to the last healthy version if error rate remains elevated.",
                ),
            }
            matched = next((v for k, v in tool_guides.items() if k in raw_tool), None)
            if matched:
                how, rectify = matched
            else:
                how = f"Operational alert triggered in **{raw_tool}** for **{service}**: `{detail}`."
                rectify = (
                    "1. Inspect correlated logs around the timestamp of this alert.\n"
                    "2. Check downstream service health (PostgreSQL, Redis, upstream APIs).\n"
                    "3. Open AI Copilot from this alert to run guided root-cause verification."
                )
            conf_label = f"{raw_tool} Tool Guidance ({self._format_conf_pct(best_conf)})"

        elapsed_ms = max(int((time.time() - start_time) * 1000), 1)
        return ErrorAnalysisResponse(
            tool=raw_tool,
            errorCategory=category,
            howItOccurred=how,
            howToRectify=rectify,
            summary=f"[{category}] {(req.title or req.message or service)[:140]}",
            confidence=conf_label,
            engineModel=f"OpsPilot-NeuralTransformer-v2 ({self.engine_mode})",
            inferenceLatencyMs=elapsed_ms,
        )

    def chat_query(
        self,
        prompt: str,
        recent_logs: List[LogItem],
        evidence: Optional[List[str]] = None,
        project_name: Optional[str] = None,
    ) -> str:
        """Interactive conversational copilot response powered by calibrated 22-class neural inference."""
        evidence_lines = [e.strip() for e in (evidence or []) if e and e.strip()]
        if evidence_lines:
            log_msgs = [l.message for l in (recent_logs or []) if l.message]
            batch_inputs = evidence_lines[:15] + log_msgs[:10]
            preds = self.classify_logs_batch(batch_inputs)
            healthy_markers = (
                "healthy", "within target", "within budget", "no breach", "no anomal",
                "error budget remaining", "succeeded", "· success", "0 errors", "0 active",
                "all checks passed", "operational",
            )
            fault_markers = (
                "breach", "exhausted", "failed", "failure", "crashloop", "oomkill",
                "oom killed", "unhealthy", "degraded", "timeout", "timed out",
                "exception", "deadlock", "fatal", "critical", "exceeded", "0% error budget",
                "0.0% error budget", "0.00% error budget",
            )
            def _is_healthy_record(text: str) -> bool:
                low = text.lower()
                return any(h in low for h in healthy_markers) and not any(f in low for f in fault_markers)

            anomalies = [
                (msg, cat, conf)
                for msg, (cat, conf) in zip(batch_inputs, preds)
                if cat not in ("NORMAL_TELEMETRY", "UNCLASSIFIED")
                and (conf >= 0.55 or conf == 0.0)
                and not _is_healthy_record(msg)
            ]
            scope_label = f" ({project_name})" if project_name else ""
            if not self.is_neural_ready:
                return f"Log classification is unavailable{scope_label}. Review the supplied evidence directly."
            if anomalies:
                def score_key(item):
                    _, _, c = item
                    return (1, 1.0) if c == 0.0 else (0, c)
                top_msg, top_cat, top_conf = max(anomalies, key=score_key)
                info = CATEGORY_TAXONOMY.get(top_cat)
                title = info["title"] if info else top_cat
                tip = (
                    info["remediation"][0].format(service=project_name or "target-service", version="active", deployment_id="live")
                    if info else "Inspect the matching logs and timeline."
                )
                conf_text = self._format_conf_pct(top_conf)
                return (
                    f"**Neural Signal Assessment{scope_label}** (`{self.engine_mode}`): "
                    f"Classified `{top_cat}` ({title}) [{conf_text}] from observed evidence (`{top_msg[:120]}`).\n"
                    f"- **Next check**: {tip}"
                )
            return (
                f"**Neural Signal Assessment{scope_label}** (`{self.engine_mode}`): "
                f"Evaluated {len(batch_inputs)} grounded record(s); no acute neural fault patterns flagged above threshold."
            )

        if not self.is_neural_ready:
            return "Log classification is unavailable. Review the project logs, metrics and deployment timeline directly."

        p_lower = (prompt or "").lower().strip()

        if p_lower in {"hi", "hello", "hey", "yo", "help", "good morning", "good afternoon", "good evening"} or p_lower.startswith(("hi ", "hello ", "hey ")):
            return (
                "### OpsPilot Sovereign AI Agent\n\n"
                f"Online with `{self.engine_mode}` ({len(self.classes)}-class calibrated model) and grounded platform tools.\n\n"
                "- **Ask about a project**: `Summarize project #1`, `Which pods are unhealthy in project #1?`, `How is CPU and memory for project #1?`\n"
                "- **Topics**: Deployments & risk, CI/CD pipelines, Kubernetes, Docker, Blackbox probes, SLOs/error budgets, AWS costs, incidents & remediation."
            )

        if any(k in p_lower for k in ["github action", "workflow", "ci/cd", "pipeline failed", "pull request", "npm err", "exit code", "compilation", "test failed", "merge conflict"]):
            analysis = self.analyze_pipeline(PipelineAnalysisRequest(
                logs=prompt + "\n" + "\n".join(l.message for l in (recent_logs or [])),
            ))
            return (
                f"### CI/CD AI Diagnosis\n\n"
                f"**Error Category**: `{analysis.errorCategory}` · **Failing Step**: `{analysis.failedStep}`\n"
                f"**Confidence**: {analysis.confidence}\n\n"
                f"**How the Error Occurred**:\n{analysis.howItOccurred}\n\n"
                f"**How to Rectify It**:\n{analysis.howToRectify}\n\n"
                f"---\n*Inference Engine: {self.engine_mode}*"
            )

        target_message = prompt
        for log in (recent_logs or []):
            if log.logLevel in ["ERROR", "FATAL", "CRITICAL"] or "error" in log.message.lower() or "exception" in log.message.lower():
                target_message = f"{prompt} | Log: {log.message}"
                break

        predicted_cat, conf = self.classify_log_neural(target_message)
        if predicted_cat not in ("NORMAL_TELEMETRY", "UNCLASSIFIED") and (conf >= 0.45 or conf == 0.0):
            info = CATEGORY_TAXONOMY.get(predicted_cat)
            if info:
                remediation_items = "\n".join(
                    f"{i+1}. {r.format(service='target-service', version='active', deployment_id='live')}"
                    for i, r in enumerate(info["remediation"])
                )
                return (
                    f"### OpsPilot Sovereign AIOps Diagnosis\n\n"
                    f"**Classification**: `{predicted_cat}` ({info['title']})\n"
                    f"**Confidence**: `{self._format_conf_pct(conf)}` (Calibrated Pre-LN Dual-Pooling Transformer)\n\n"
                    f"**Root Cause**:\n{info['root_cause'].format(service='target-service', version='active', deployment_id='live')}\n\n"
                    f"**Summary**:\n{info['summary'].format(service='target-service', version='active', deployment_id='live')}\n\n"
                    f"**Prescriptive Remediation**:\n{remediation_items}\n\n"
                    f"---\n*Inference Engine: {self.engine_mode}*"
                )

        if any(k in p_lower for k in ("hikari", "database", "db", "postgres")):
            return (
                "### Database & Connection Pool Analysis\n\n"
                "- Check PostgreSQL connections and HikariCP pool metrics for the affected service.\n"
                "- **Recommended Diagnostic**: `SELECT pid, now() - xact_start AS duration, query FROM pg_stat_activity WHERE state != 'idle';`\n"
                "- **Remediation**: Tune `SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE` or shorten `@Transactional` boundaries."
            )
        if any(k in p_lower for k in ("deploy", "rollback", "risk")):
            return (
                "### Deployment & Release Governance\n\n"
                "- Compare error rates before and after deployment.\n"
                "- **Risk Gate**: Use `/api/v1/ai/assess-risk` or ask about `deployment #<id>` to evaluate live release risk."
            )
        if any(k in p_lower for k in ("slo", "sli", "error budget", "burn")):
            return (
                "### SLO & Error Budget Analysis\n\n"
                "- Specify `project #<id>` to inspect configured availability/latency objectives, burn rates, and breach attributions."
            )
        if any(k in p_lower for k in ("cost", "aws", "billing", "spend", "right-sizing", "capacity")):
            return (
                "### Capacity & AWS Cost Analysis\n\n"
                "- Specify `project #<id>` to inspect AWS billing snapshots and over-provisioning/right-sizing signals."
            )
        if any(k in p_lower for k in ("oom", "memory")):
            return (
                "### Memory & Cgroup Boundary Analysis\n\n"
                "- Exit code 137 alone cannot establish an out-of-memory event. Check the termination reason and cgroup events.\n"
                "- Compare peak container memory with `resources.limits.memory` before changing limits."
            )

        return (
            f"### OpsPilot Sovereign AI Copilot\n\n"
            f"Analyzed request across {len(recent_logs or [])} telemetry event(s) with `OpsPilot-NeuralTransformer-v2` ({self.engine_mode}, {len(self.classes)} classes).\n"
            "- **Try**: Specify `project #<id>`, `incident #<id>`, `pipeline #<id>`, `deployment #<id>`, or paste a stack trace."
        )
