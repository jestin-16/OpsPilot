# OpsPilot — Phase 2 Architecture & Step-by-Step Implementation Plan

> **Feedback & next-step notes:** [responses.md](./responses.md)
> **Project:** `AJC25MCA-2035` — Main Project | **Author:** Jestin Shaji | **Scrum Master:** Ms. Susmin Mariam Chacko (Assistant Professor, Dept. of Computer Applications)

---

## 1. Executive Summary

### Problem Statement
Modern cloud-native applications generate huge volumes of operational data across deployments, application logs, infrastructure metrics, CI/CD pipelines, and containers. When something breaks, engineers still have to manually jump between separate tools to correlate timestamps, logs, and metrics—increasing resolution time (MTTR) and risking repeated failures.

### Phase 2 Goal
Phase 1 established the core Internal Developer Platform (RBAC, Projects, Deployments, Docker/Kubernetes management, Monitoring, Centralized Logging, and Notifications).

**Phase 2** upgrades OpsPilot from a management dashboard into an **AI-driven Intelligent Operations (AIOps) Layer** built around one consistent workflow:

> **Error Detected (Any Tool) → Unified Notification → AI Root-Cause Mapping → Guided Rescue / Remediation**

---

## 2. Core Design Pattern: How Tools, Notifications & AI Work Together

To avoid fragmented error views across different screens, OpsPilot Phase 2 separates **deep inspection** from **centralized AI triage**:

1. **Tool Pages = Deep Raw Inspection**
   Each section (`GitHub Activity`, `Kubernetes`, `Docker`, `Blackbox Probes`, `Deployments`, `System Logs`) stays focused on live telemetry, raw logs, container/pod state, and resource controls.
2. **Notification Center = Unified Cross-Tool Error Inbox & AI Triage**
   Whenever *any* integrated tool reports a failure (CI/CD failure, `CrashLoopBackOff`, container crash, Blackbox TLS/HTTP failure, deployment error, or log anomaly):
   - It creates a normalized notification tagged by source (`GITHUB_ACTIONS`, `KUBERNETES`, `DOCKER`, `BLACKBOX`, `DEPLOYMENT`, `INCIDENT`, `SYSTEM_LOGS`).
   - It automatically maps the error context to `ai-service` (`/api/v1/ai/analyze-pipeline` or `/api/v1/ai/analyze-error`) via `ErrorNotificationAiService`.
   - Every error card displays: **What happened (How the error occurred)**, **How to fix it (Rectification / Rescue)**, a **Re-analyze with AI** button, and a **deep link** straight back to the failing tool/logs.
3. **Guided Rescue = Safe Execution (Step 7 — Implemented)**
   Instead of stopping at text advice, AI remediation suggestions connect to symptom-matched runbooks and human-approved operational actions (`RemediationService` + `GuidedRemediation.tsx` for Kubernetes pod restart/scaling, Docker container start/restart, CI/CD reruns, and deployment rollbacks) with full `remediation_executions` and `audit_logs` persistence.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Tool Signal Sources (Phase 1 + 2)                    │
│  GitHub Actions / Git · Kubernetes · Docker · Blackbox · Logs · Deploys │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ Failure / Anomaly Event
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│             Unified Notification Pipeline (observability-service)       │
│  Normalize Source Type ─▶ Persist Notification ─▶ Enrich via ai-service │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
          ┌─────────────────────────┴─────────────────────────┐
          ▼                                                   ▼
┌───────────────────────────┐                       ┌───────────────────────┐
│   Notification Center     │                       │   Deep Tool View      │
│ • Cross-tool error inbox  │─── Deep Link ────────▶│ • Full logs & metrics │
│ • AI Root Cause ("Why")   │                       │ • Container/Pod state │
│ • AI Fix ("How to rescue")│                       │ • Commit / PR context │
└─────────────┬─────────────┘                       └───────────────────────┘
              │ (Step 7: Guided Remediation)
              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│         Human-Approved Rescue Actions + Incident & Audit Trail          │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Current Platform Stack & Architecture

| Layer | Implemented in OpsPilot (Phase 1 + Phase 2) | Next Steps & Phase 3 Evolution |
|---|---|---|
| **Frontend** | React, TypeScript, Tailwind CSS (Nginx ingress on `:80` / `:8080`); Unified Notification Center, Operational Timeline (`OperationalInsights.tsx`), Pre-Deploy Risk (`DeploymentRisk.tsx`), Predictive Anomalies (`PredictiveAnomalyPanel.tsx`), Alert Correlation (`AlertCorrelationPanel.tsx`), Guided Remediation (`GuidedRemediation.tsx`), Capacity/Cost (`CapacityCostPanel.tsx`), SLOs (`SourceReliability.tsx`, `BlackboxMonitoring.tsx`), AI Copilot & Admin AI Drift view | Selenium E2E coverage for Phase 2 workflows; direct remediation deep-links from Notification Center |
| **Core Backend** | Spring Boot `core-service` (`:8082`) — Auth/RBAC, Projects, CI/CD, Deployments, Incidents, K8s; `InvestigationService`, `DeploymentRiskService`, `MetricDetector`/`AnomalyRecorder`, `IncidentCorrelationService`, `RemediationService`, `AwsCostService`, `SloService` (Flyway `V1`–`V34`) | Scheduled K8s pod failure watcher; production alert-rule threshold calibration; live cluster/Docker/AWS IAM validation |
| **Observability Backend** | Spring Boot `observability-service` (`:8083`) — Metrics, Loki queries, Webhooks, Notifications, AI bridge (`ErrorNotificationAiService`, `PipelineAiAnalysisService`, `AiAssistantService`, `CopilotEvidenceSupport`, `LogIngestService` batch classification) | Route `GenericWebhookIngestController` severe logs, `BlackboxService` failures, and `SloService` breaches through `ErrorNotificationAiService`; scheduled Blackbox SLO probing |
| **Log Streaming** | Spring Boot `log-watcher-service` (`:8084`) — Real-time K8s pod log SSE | Stream severe pod log patterns directly into notification + incident correlation |
| **AI Microservice** | Python FastAPI `ai-service` (`:8086`) — `OpsPilot-NeuralTransformer-v2` (ONNX INT8, 15 classes) + `AIOpsSeq2SeqTransformer` (`/health`, `/model-info`, `/metrics`, `/drift-check`, `/diagnose`, `/analyze-pipeline`, `/analyze-error`, `/chat`, `/classify`, `/classify/batch`) | Rebuild `.venv` for current workspace path; scheduled drift checks & `retrain_job.py` alerts; RAG over resolved incidents & runbooks |
| **Data & Telemetry** | PostgreSQL 15, Prometheus, Grafana Loki, Grafana (`monitoring` profile), Blackbox Exporter, AWS Cost Explorer SigV4 client | Full `docker compose up --build` validation; live Prometheus label coverage (`project`, `environment`, `source`, HTTP metrics) |

---

## 4. Target Users & Capabilities

| Role | Key Capabilities in Phase 2 |
|---|---|
| **Developer** | Investigate incidents with correlated logs + deploy history + AI explanations; inspect CI/CD commit/PR/action errors; query the AI Operations Assistant; review deployment risk scores & SLO trends. |
| **DevOps Engineer** | Monitor infrastructure anomalies, capacity forecasts, and deduplicated/prioritized alerts; review CPU/memory/cost optimization insights; execute guided runbook rescue actions. |
| **Administrator** | Configure AI integrations, RBAC permissions, alert thresholds, and SLO policies; audit all AI recommendations and human-approved remediation executions. |

---

## 5. Step-by-Step Upgrade Roadmap (Mapped to Phase 2 Modules)

### Progress Overview

- [x] **Step 1 — Git, GitHub Actions Logs, Commit & Pull Request Logs + Cross-Tool AI Notifications** *(Completed 2026-12-09)*
- [x] **Step 2 — Intelligent Incident Analysis & Unified Operational Insights** *(Modules 1 & 3, verified 2026-12-16)*
- [x] **Step 3 — Deployment Intelligence & Pre-Deploy Risk Recommendations** *(Module 2 — implemented)*
- [x] **Step 4 — Anomaly Detection & Predictive Monitoring** *(Module 4 — implemented)*
- [x] **Step 5 — Grounded AI Operations Assistant with RBAC** *(Module 5 — implemented)*
- [x] **Step 6 — Intelligent Alert Correlation & Noise Reduction** *(Module 6 — implemented)*
- [x] **Step 7 — Guided Remediation & Runbook Assistant (Human-Approved Rescue)** *(Module 7 — implemented)*
- [x] **Step 8 — Infrastructure Capacity & Cost Optimization** *(Module 8 — implemented)*
- [x] **Step 9 — Service Health & SLO / Error-Budget Insights** *(Module 9 — implemented)*

---

### Implementation checkpoint · 17 December 2026

All Phase 2 modules (Steps 1–9) now have application implementations and regression test coverage. Remaining items reflect live production calibration or cluster/cloud credential validation in the target environment.

| Step | Available now | Remaining work |
|---|---|---|
| 2 | Open linked incidents in the inbox, page through project history, inspect automatic reports and request a fresh investigation. | Verified on disposable PostgreSQL and Prometheus with a scheduled memory alert. Older notices without incident IDs retain project navigation. |
| 3 | Live Operations and the project deployment dialog share an authorized risk endpoint (`GET /api/v1/projects/{projectId}/deployments/risk`). `DeploymentRiskService` emits itemized `factors`, historical failure rates, rollout strategies, and empirical `calibration` / `calibrationSummary` metrics (Laplace-smoothed tier rates & sample-size guidance). Users can save pre-deploy risk checks (`POST /api/v1/projects/{projectId}/deployments/risk/checks`) that link once to the next matching completed manual deployment and surface in `DeploymentRisk.tsx`. | Calibrate production heuristic weights against real cluster outcomes once >=10 linked checks per environment accumulate. |
| 4 | Prometheus scans compare CPU, memory, network egress, HTTP 5xx rates and latency against distinct minute-aligned baseline observations. Active project anomaly incidents (`OPEN`, `INVESTIGATING`, `MITIGATED`) persist stable signal+condition state via Flyway [V30](backend/shared-lib/src/main/resources/db/migration/V30__incident_anomaly_signals.sql), emit enriched Metrics notifications, and expose learned baselines, `3σ` thresholds, linear slope saturation ETAs, and active signals via `GET /api/v1/projects/{projectId}/anomalies` (`AnomalyMonitoringController` + `PredictiveAnomalyPanel.tsx`). | Tune per-service baseline sigma multipliers against live production traffic traces. |
| 5 | Enforces project RBAC on `/query` and `/chat` before telemetry or AI calls; handles scoped queries across deployments, incidents, logs, pipeline failure evidence, and project-labelled Prometheus CPU/memory and `kube_pod_status_phase` pod phases (plus DB pod records, secret redaction, deterministic fallbacks, and clickable deep links). | Validate project labels and pod phase coverage in the target cluster. |
| 6 | Cross-tool alert correlation (`IncidentCorrelationService`, Flyway [V31](backend/shared-lib/src/main/resources/db/migration/V31__alert_correlation_intelligence.sql)) carries `environment` and `service` identifiers, groups cross-tool failure signals within configurable project windows without merging across environments, scores blast radius (`SERVICE` / `ENVIRONMENT` / `PROJECT_WIDE`) with configurable critical services and weights, persists `alert_recurrence_stats`, and exposes `GET /api/v1/projects/{projectId}/alert-correlation` and `PUT /api/v1/projects/{projectId}/alert-correlation/config` (`AlertCorrelationController` + `AlertCorrelationPanel.tsx` in Live Operations). | Validate alert metadata labels across live webhook producers. |
| 7 | `RemediationService` (Flyway [V32](backend/shared-lib/src/main/resources/db/migration/V32__guided_remediation.sql)) matches incident symptoms and project integrations to runbooks with expected impact and required role, enforces explicit human approval and owner/DevOps/Admin authorization before executing Kubernetes pod restart or deployment scaling (`KubernetesConnector` / `ApiClient`), Docker container restart/start (`DockerConnector`), CI/CD workflow reruns (`CicdConnector`), or deployment rollbacks, and records before/after states in `remediation_executions` and `audit_logs` (`GuidedRemediation.tsx`). | Verify live execution against target cluster/Docker/GitHub credentials. |
| 8 | `AwsCostService` and `CapacityCostController` (Flyway [V33](backend/shared-lib/src/main/resources/db/migration/V33__capacity_cost_optimization.sql)) ingest AWS Cost Explorer `GetCostAndUsage` snapshots via SigV4 (`POST /api/v1/projects/{projectId}/capacity-cost/sync-aws`) or billing imports (`/import`), pair 30-day/projected USD spend with 7-day utilization signals, and surface advisory right-sizing and savings estimates (`CapacityCostPanel.tsx`). | Connect live AWS IAM credentials with `ce:GetCostAndUsage` permission in target environment. |
| 9 | `SloService` and `SloController` (Flyway [V34](backend/shared-lib/src/main/resources/db/migration/V34__slo_objectives_and_breaches.sql)) persist availability, latency, and max error-rate objectives (`slo_objectives`), evaluate Prometheus HTTP request metrics and Blackbox probe samples (`/api/v1/projects/{projectId}/slos`), and automatically attribute breaches to recent deployments, active incidents, and commits (`slo_breach_attributions`) in `SourceReliability.tsx` and `BlackboxMonitoring.tsx`. | Validate HTTP latency/status label coverage in live Prometheus scrapes. |

#### Using the new features

- In **Live Operations**, choose a project and select **Browse project history**. The server returns 50 rows at a time, ordered by timestamp, event type and record ID. Each page uses the initial upper time bound. The live snapshot remains separate.
- Expand **Alert correlation, blast radius & recurrence** in **Live Operations** to inspect active incident clusters ranked by blast radius score, review recurring alert counts, and configure the correlation window, blast-radius weight, and critical services.
- Expand **Infrastructure cost & right-sizing** in **Live Operations** to sync AWS Cost Explorer billing snapshots, import billing line items, and review compute right-sizing recommendations.
- Open **Projects → Deployments** to check risk before recording a release, and optionally click **Save pre-deploy check** to snapshot the risk level for the current version, environment and optional service. The form records outcomes and does not run a deployment.
- In **Notification Center**, open **Metrics** or follow an incident link. Toggle **Grouped by incident** to see individual notices. In **Incident Management**, expand **Verify recovery** for read-only log-window verification or use **Guided remediation & runbook rescue** to inspect matched runbooks, enter target parameters, explicitly approve execution, and review the remediation audit log.
- In Copilot, ask natural questions such as “How is CPU and memory for project #1?”, “Which pods are unhealthy in project #1?”, “Why did pipeline #7 fail?”, “Review incident #12”, or “Summarize project #3” for targets you can access. The server authorizes the target project first, retrieves strictly `project="<id>"` Prometheus CPU/memory and pod-phase evidence alongside project-only DB pod, pipeline, incident, deployment, and log records with secret redaction, falls back deterministically when `ai-service` is unavailable, and returns clickable deep links to the matching views.
- In **Live Operations → Capacity and reliability**, select a registered Docker monitoring source or create persistent **Availability & Latency SLOs**. Breaches automatically link to recent deployments, incidents, and commits. In **Blackbox Probes**, select a project to save and evaluate persistent probe SLO targets with breach attribution.

#### Calculation and data limits

The release score adds up to 50 points for the historical failure fraction, 60 for any high or critical project alert (otherwise 25 for any open alert), 35 for resources outside recognized healthy states and 30 for CPU, memory or network egress at 90% or above. The score caps at 100. Medium starts at 25 and high at 60. Insufficient release history, missing resources or incomplete metrics prevent a low rating. Environment filters use exact label values. Alert scope is project-wide. Pre-deploy risk calibration (Flyway [V29](backend/shared-lib/src/main/resources/db/migration/V29__deployment_risk_checks.sql)) links only the latest prior unconsumed check once per completed manual deployment and excludes unmatched, pending, simulated and historical un-checked releases; scores remain heuristics rather than failure probabilities while sample sizes stay small.

With Prometheus enabled, the core worker checks project-labelled series once a minute. It requires at least 40 distinct minute-aligned earlier observations and five distinct minute-aligned recent one-minute observations (rejecting gaps and deduplicating repeated timestamps). The detector checks deviations above three standard deviations with a minimum change, sustained load and a simple ten-minute linear projection for rising resource usage. Stable signal+condition identities are stored per active incident in `incident_anomaly_signals` so repeats and downgrades do not emit duplicate writes or notifications, while fresh reports reopen after resolution. Treat these results as leads. No infrastructure changes are triggered.

Capacity guidance requires at least 135 valid hourly samples out of 168. The HTTP objective weights non-5xx results by request volume. Each window needs at least 80% hourly coverage, identifiable response statuses and nonzero request volume. A burn rate over 1× means the observed error fraction exceeds the permitted fraction.

Probe budget burn divides the fraction of missed probes by the permitted failure fraction. A failed or slow probe counts once. The window includes returned probe results only.

---

### Step 1 — GitHub Activity, CI/CD Logs & AI Error Notification Mapping *(Done)*
**What was built:**
- **GitHub Activity & CI Intelligence** (`GithubActivity.tsx`, `PipelineDetail.tsx`): Unified tabs for `GitHub Actions Logs`, `Commit Logs`, and `Pull Request Logs`, KPI filter strip, GitHub sync, and commit/PR lifecycle trace drawers.
- **Structured Pipeline Log Inspector**: Job/step breakdown, log section tabs, search, `Errors Only` toggle, and error highlighting.
- **AI Error Mapping** (`POST /api/v1/ai/analyze-pipeline`, `POST /api/v1/ai/analyze-error`, `ErrorNotificationAiService.java`): Classifies CI/CD, Git, Docker, Kubernetes, Blackbox, dependency, lint/typecheck, auth, and runtime errors into **How the error occurred** and **How to rectify it**.
- **Unified Notification Center** (`NotificationCenter.tsx`, `POST /api/v1/notifications/{id}/analyze`): Tool-filtered error inbox (`All`, `CI/CD`, `Kubernetes`, `Docker`, `Blackbox`, `Logs`, `Deployments`) with inline AI diagnosis and deep links.

---

### Step 2 — Intelligent Incident Analysis & Unified Operational Insights *(Modules 1 & 3)*
**Goal:** Connect separate failures into a single correlated story so engineers immediately see *what changed right before an outage*.

- **Module 1 (Intelligent Incident Analysis):**
  - Correlate deployment timestamps, commit/PR events, pod restarts (`CrashLoopBackOff` / `OOMKilled`), log error spikes, and metric changes around the failure window.
  - Auto-generate probable root cause + supporting evidence and persist investigation history on incidents.
- **Module 3 (Unified Operational Insights):**
  - Build a unified, filterable **Operational Timeline** (filter by project, environment, service, and time range) combining deployments, K8s events, container events, alerts, and error logs.
  - Surface contextual incident links directly from Notification Center alerts and feed correlated context to the AI Assistant.

---

#### Investigation workflow

1. Open a project notification and choose **View project timeline**. Select an incident to open its detail drawer, or open the incident directly in Incident Management.
2. Choose **Investigate and save**. The server checks project access, evaluates the 30 minutes ending at incident onset (creation time if onset is absent), then saves the findings and supporting evidence.
3. Compare the latest 20 reports in the drawer. **Review this report with Copilot** includes the selected report in the prompt. The server also retrieves the latest stored report for that incident. Saving a report does not invoke Copilot or change incident status.

| Signal | Interpretation and limits |
|---|---|
| Application errors | Count ERROR, FATAL and CRITICAL database logs. Flag at least five in the final five minutes when the per-minute rate is at least three times the preceding 25-minute rate. A zero baseline still requires five errors. |
| Workload failures | Look for OOMKilled and CrashLoopBackOff in alert types and messages. Match the affected service or resource exactly when present. Otherwise use project-wide evidence. Missing matches do not prove health. |
| Project changes | Include up to three recent real deployments, three commit records and three merged PRs. Timestamps show proximity only. No service-level attribution is inferred. |

**API and storage**

- `POST /api/v1/incidents/{id}/investigations` creates a rule-based report. The server derives the project from the incident. Project-less incidents are unsupported.
- `GET /api/v1/incidents/{id}/investigations` checks the same project access and returns the latest 20 reports, newest first.
- Flyway [V24](backend/shared-lib/src/main/resources/db/migration/V24__incident_investigations.sql) adds append-only report history with cascading deletion when the parent incident or project is deleted. Reports store derived counts and selected identifiers without raw log or alert messages.
- Incident creation rejects deployment and pipeline references outside the selected project.

- [V25](backend/shared-lib/src/main/resources/db/migration/V25__incident_links_and_queue.sql) stores incident references on notifications and flags new incidents for investigation. The core worker polls every 15 seconds. Claiming a project incident and saving its first automatic report share a transaction. Existing incidents are not backfilled.
- [V26](backend/shared-lib/src/main/resources/db/migration/V26__source_reliability_target.sql) adds the optional success target to Docker monitoring sources.
- [V27](backend/shared-lib/src/main/resources/db/migration/V27__alert_correlation.sql) queues newly generated monitoring alerts for core to link to incidents. Old alerts stay unchanged. Core claims up to 20 pending alerts per poll, skips locked rows and retries failed deliveries after fresh work. The claim, incident link and in-app delivery share a transaction. The queue only uses the in-app channel of matching policies. A notice for one incident no longer suppresses another incident under the same policy.
- The project routes under `/api/v1/projects/{projectId}` include `GET /timeline`, `GET /deployments/risk`, `GET /reliability` and `GET` or `PUT /reliability/{sourceId}`. Recovery verification uses `POST /api/v1/incidents/{id}/verify-recovery` with explicit approval.

**Verification**

On 17 December 2026 the production frontend build, `oxlint`, 228 frontend tests (33 files), 576 backend tests across `shared-lib` (241), `core-service` (179), `observability-service` (136), and `log-watcher-service` (20), 20 `ai-service` pytest tests, and the live PostgreSQL 15 + Prometheus + `ai-service` acceptance check passed.

Run the [acceptance check](verification/scripts/phase2_investigations.py) from the repository root with Python 3, Java 17 and a local Docker daemon.

```sh
python3 verification/scripts/phase2_investigations.py
```

The check builds both services with the Maven wrapper and starts disposable PostgreSQL 15, Prometheus, and `ai-service` instances on loopback ports. It applies V1–V34 to an empty database, registers two developers and loads [synthetic telemetry](verification/scripts/phase2-telemetry.sql). The scheduled memory rule and the anomaly detector produce separate incidents. The check verifies scoped evidence, denial of cross-user access, report history, notification links, timeline filters, deployment risk, alert correlation config, remediation approval/RBAC enforcement, AWS billing import, persistent SLO probe evaluation with breach attribution, and live ONNX INT8 AI health, model info, batch log classification, and Copilot grounding. It forces a failed inbox write and verifies rollback and automatic retry. It removes the containers and stops all services on exit.

The test uses a memory threshold of 900 bytes with synthetic readings of 200 and 950 bytes. It leaves existing databases untouched. Before production rollout, check the configured global rules. V10 seeds a threshold of 1 for both CPU (percent of a core) and memory (bytes), which can trigger on normal usage. Production threshold calibration, live Loki ingestion and external delivery are outside this check.

**Acceptance checks**

- [x] Add authorized historical metric queries and distinguish missing samples from zero usage.
- [x] Trigger one investigation per new project incident, with idempotent retries and a manual refresh option.
- [x] Connect notifications to exact incident IDs and paginate the timeline beyond the recent snapshot.
- [x] Verify the migration and investigation workflow on a disposable PostgreSQL stack with representative telemetry.

---

### Step 3 — Deployment Intelligence & Recommendations *(Module 2)*
**Goal:** Catch risky releases *before* deploying, based on live infrastructure health and past deployment patterns.

- Evaluate live CPU, memory, network utilization, active alerts, and service health pre-deploy.
- Analyze historical deployment success/failure rates per project/service.
- Compute a **Deployment Risk Score** (Low / Medium / High) with clear reasons and recommend rollout strategies (e.g., rolling, canary, staged, or delay/review).

---

### Step 4 — Anomaly Detection & Predictive Monitoring *(Module 4)*
**Goal:** Spot abnormal metric behaviour and resource exhaustion *before* downtime occurs.

- Learn baselines from Prometheus time-series metrics (CPU, memory, network, request latency, error rate).
- Flag statistical/ML deviations and forecast near-term resource saturation (early capacity warnings).
- Automatically push anomaly findings into the Notification Center (with AI explanation) and Step 2 Incident Correlation.

---

### Step 5 — AI Operations Assistant *(Module 5)*
**Goal:** Turn the AI Copilot into a **platform-grounded assistant** rather than a generic chat window.

- Allow Developers and DevOps Engineers to ask natural-language questions about live deployments, incidents, logs, Kubernetes pods, and Prometheus metrics.
- Ground every response in real platform APIs/data and include clickable deep links to affected projects, logs, pipelines, and deployments.
- Enforce **RBAC filtering** so users only query projects and operational data they are authorized to view.

---

### Step 6 — Intelligent Alert Correlation & Prioritization *(Module 6)*
**Goal:** Eliminate alert storms in the Notification Center by grouping symptoms into one prioritized incident.

- Deduplicate and cluster related alerts by service, environment, time window, and event context (e.g., 15 pod crash alerts + 1 blackbox down alert from the same bad deploy → 1 grouped incident).
- Prioritize by configurable severity and service blast radius.
- Track recurring alert patterns and frequently failing services.

---

### Step 7 — Guided Remediation & Runbook Assistant *(Module 7 — "AI Rescue")*
**Goal:** Upgrade "How to rectify it" text into **actionable, safe, human-approved rescue workflows**.

- Match incident symptoms and correlated evidence against documented troubleshooting runbooks.
- Present step-by-step remediation options with **expected impact** and **required role/permissions**.
- Require **explicit human approval** before executing any action against Docker, Kubernetes, or deployment pipelines (rollback, pod restart, scale-up, etc.).
- Persist a full **Remediation Audit Log** (who approved, what ran, before/after outcome).

---

### Step 8 — Infrastructure Capacity & Cost Optimization *(Module 8)*
**Goal:** Identify wasted compute and overloaded nodes to support cost-aware capacity planning.

- Analyze historical utilization across projects and environments to flag consistently underutilized or over-stressed resources.
- Integrate AWS Cost & Usage data (where cloud billing is connected) alongside cluster utilization metrics.
- Surface right-sizing and cost-saving recommendations for review (read-only/advisory; no automatic infrastructure mutations).

---

### Step 9 — Service Health & SLO Insights *(Module 9)*
**Goal:** Measure long-term reliability against explicit engineering targets.

- Configure Service-Level Indicators (SLIs: availability, latency, error rate) and Service-Level Objectives (SLOs) per service/environment.
- Track **error-budget burn rate** and highlight services repeatedly breaching thresholds.
- Link SLO drops directly to recent deployments, anomalies, and incidents.

---

## 6. Execution-Ready Working Plan (Next Steps)

All Phase 2 code modules (Steps 1–9) are implemented in the working tree. The remaining work is organized below as a dependency-ordered engineering execution plan with exact file targets, implementation specs, verification commands, and exit criteria.

### Execution Order & Dependencies

```text
[W1: Toolchain + Clean Baseline Commit]
        │
        ├──▶ [W2: Unified Notification & AI Triage Gap Closure]
        │           │
        │           ▼
        └──▶ [W3: Production Calibration & Live Stack Smoke Test]
                    │
                    ▼
             [W4: Phase 2 Selenium E2E + Scheduled Probes/Drift]
                    │
                    ▼
             [W5: Phase 3 RAG Copilot & Automated Retraining]
```

---

### Workstream 1 — Toolchain Repair, Hygiene & Phase 2 Baseline Commit *(Completed 2026-12-17)*

**Objective:** Lock in a clean, reproducible commit for Steps 3–9 (`V31`–`V34`) and restore all local test runners in `/home/jestin/Projects/OpsPilot`.

| Task | Exact Action / Target | Done Criteria |
|---|---|---|
| **W1.1** Clean stray workspace artifacts | [x] Removed stray 0-byte root files (`frontend@0.0.0`, `vite`) and kept `ai-service/data/raw/ZooKeeper_structured.csv` alongside sibling raw LogHub CSVs. | `git status` contains only intended project source, data, migration, test, and doc files. |
| **W1.2** Repair `ai-service/.venv` | [x] Updated 39 wrapper/activate scripts in `ai-service/.venv/bin/` from stale `/mnt/Data/OpsPilot/ai-service/.venv` paths to `/home/jestin/Projects/OpsPilot/ai-service/.venv`. | `ai-service/.venv/bin/pytest -q` executes and passes (`20 passed`). |
| **W1.3** Run full local verification gate | [x] Verified:<br>1. `cd frontend && npm run lint && npm run build && npm test` (`oxlint` 0 errors, `2,677` modules built, `33` files / `228` tests passed)<br>2. `cd backend && ./mvnw -B --no-transfer-progress test` (`576` tests passed: `241` + `179` + `136` + `20`)<br>3. `cd ai-service && .venv/bin/pytest -q` (`20` tests passed)<br>4. `python3 verification/scripts/phase2_investigations.py` (V1–V34 + live PostgreSQL/Prometheus/ONNX check passed) | Zero lint/build errors; all unit tests and the disposable PostgreSQL + Prometheus + `ai-service` acceptance script pass. |
| **W1.4** Commit Phase 2 sprint | [x] Committed the verified Phase 2 baseline (`Steps 1–9`, `V31`–`V34`, updated `phase.md`, `README.md`, and `summary.md`). | Clean `git status` on `main` before starting Workstream 2. |

---

### Workstream 2 — Close Cross-Tool Unified Notification & AI Triage Gaps

**Objective:** Fulfill the core architecture rule (*every tool error → normalized notification → `ErrorNotificationAiService` analysis + rescue → Notification Center*) with zero blind spots.

| Task | Files & Exact Change | Verification & Done Criteria |
|---|---|---|
| **W2.1** Normalize `sourceType` in `InAppNotificationChannel` | In [InAppNotificationChannel.java](backend/core-service/src/main/java/com/opspilot/notification/InAppNotificationChannel.java#L38-L51), map `alert.getEventType()` directly to canonical `sourceType` (`POD_CRASHED`, `OOMKILLED`, `CRASHLOOPBACKOFF` → `KUBERNETES`; `CONTAINER_EXITED` → `DOCKER`; `BLACKBOX_DOWN`, `HEALTH_CHECK_FAILURE` → `BLACKBOX`; `PIPELINE_FAILED` → `GITHUB_ACTIONS`; `DEPLOYMENT_FAILED` → `DEPLOYMENT`; `HIGH_CPU`, `HIGH_MEMORY`, `METRIC_ANOMALY` → `PROMETHEUS`; `REPEATED_ERROR_LOGS` → `SYSTEM_LOGS`) before calling `ErrorNotificationAiService.enrichAndSaveNotification(...)`. | Extend `InAppNotificationChannel` / `ErrorNotificationAiServiceTest` to verify every `eventType` lands in the right `NotificationCenter.tsx` tab. |
| **W2.2** Route generic webhook logs through `LogIngestService` | Update [GenericWebhookIngestController.java](backend/observability-service/src/main/java/com/opspilot/controller/GenericWebhookIngestController.java#L68-L105) to map parsed entries to `LogEntry` and call `LogIngestService.ingest(...)` (when `source.getProject()` is present) instead of raw `logRepository.save(...)`, and queue severe bursts via `AlertEvaluator` / `ErrorNotificationAiService`. | Severe webhook logs receive secret masking (`CredentialMasker`), neural `ai_category` tagging, and SSE `LogHub` broadcast. |
| **W2.3** Enrich webhook notifications in `WebhookController` | In [WebhookController.java](backend/observability-service/src/main/java/com/opspilot/controller/WebhookController.java#L146-L152), route error/failure notifications through `ErrorNotificationAiService` (with `projectId`, normalized `sourceType`, and `title`) and avoid creating noisy `SYSTEM_ALERT` notifications for non-error `push` events unless flagged as `INFO` activity. | Failed GitHub/GitLab webhook deliveries produce `GITHUB_ACTIONS` notifications with `aiExplanation` & `aiRemediation`. |
| **W2.4** Emit notifications on Blackbox probe failures & SLO breaches | 1. In [BlackboxController.java](backend/observability-service/src/main/java/com/opspilot/controller/BlackboxController.java) / [BlackboxService.java](backend/observability-service/src/main/java/com/opspilot/service/BlackboxService.java), accept optional `projectId` (authorized via `ProjectAccess`) and, when a probe returns `UNREACHABLE` (`success == 0.0`) or HTTP `>= 500`, emit a cooldown-deduplicated `BLACKBOX` notification via `ErrorNotificationAiService`.<br>2. In [SloService.java](backend/core-service/src/main/java/com/opspilot/service/SloService.java#L239-L307) (`recordAttributedBreach`), emit a deduplicated `SLO_BREACH` notification (`BLACKBOX` if `probeUrl != null`, else `PROMETHEUS`) linked to `attributedIncidentId` when a new breach row is inserted. | Probe failures and new SLO breaches appear in Notification Center with AI root cause, rescue steps, and `/blackbox` or `/operations` deep links; repeated failures within the cooldown window do not spam. |
| **W2.5** Scheduled Kubernetes pod failure watcher | Add a scheduled watcher in `core-service` (guarded by `KUBERNETES_ENABLED=true` or active `ProviderType.KUBERNETES` integrations) using [KubernetesService.java](backend/core-service/src/main/java/com/opspilot/service/KubernetesService.java) / [KubernetesConnector.java](backend/shared-lib/src/main/java/com/opspilot/connector/impl/KubernetesConnector.java) to detect `CrashLoopBackOff`, `OOMKilled`, and `Failed` pods and queue deduplicated `POD_CRASHED` / `OOMKILLED` alerts via `AlertEvaluator` → `AlertCorrelationQueue`. | Failing cluster pods automatically create correlated incidents and `KUBERNETES` AI-enriched notifications without waiting for manual UI opens. |
| **W2.6** Direct remediation link from Notification Center | In [NotificationCenter.tsx](frontend/src/pages/NotificationCenter.tsx#L590-L620), surface a clear **Open Guided Remediation →** CTA when `selected.incidentId && selected.projectId` is present (in addition to `Investigate incident #...` and `Fix with AI Copilot`). | Clicking from a Notification Center error card opens the incident drawer with `GuidedRemediation` ready. |

---

### Workstream 3 — Production Calibration & Live Stack Verification

**Objective:** Replace development-only seed values and validate the full Docker Compose stack against live infrastructure credentials.

| Task | Exact Action / Target | Verification & Done Criteria |
|---|---|---|
| **W3.1** Fix V10 seeded alert thresholds | Add Flyway migration `V35__calibrate_default_alert_rules.sql` (without altering existing `V10` checksum) to raise global `HIGH_CPU` (`>= 85`) and `HIGH_MEMORY` (`>= 85`) thresholds from `1` so live clusters do not alert on idle workloads. *(Keep `phase2_investigations.py` overriding its test rule to `900` as before.)* | Fresh `V1`–`V35` migration succeeds; normal host CPU/memory does not trigger false alerts. |
| **W3.2** Full-stack `docker compose` smoke test | Configure `.env` (`OPSPILOT_ENCRYPTION_KEY`, `JWT_SECRET`, `GRAFANA_ADMIN_PASSWORD`) and run `./start.sh --build --no-tunnel --no-runner`. Verify health of `postgres`, `core-service`, `observability-service`, `log-watcher-service`, `ai-service`, `frontend`, `prometheus`, `loki`, and `blackbox`. | Gateway responds `200` on `http://127.0.0.1:80` and `/api/v1/auth/health`; `/api/v1/ai/health` reports `ready: true`. |
| **W3.3** Validate live Prometheus label coverage | Verify target cluster scrapes emit `project`, `environment`, `source`, `kube_pod_status_phase`, and HTTP request/latency metrics required by `ProjectMetrics`, `MetricDetector`, `CopilotEvidenceSupport`, and `SloService`. | `GET /api/v1/projects/{id}/anomalies`, `GET /api/v1/projects/{id}/slos`, and Copilot pod/CPU queries return `telemetryAvailable: true`. |
| **W3.4** Validate live Remediation & AWS Cost Explorer | Execute one approved dry/non-destructive runbook per provider (`K8S_RESTART_POD` / `K8S_SCALE_DEPLOYMENT`, `DOCKER_RESTART_CONTAINER`, `PIPELINE_RERUN`) via `POST /api/v1/incidents/{id}/remediations/execute`, and run `POST /api/v1/projects/{id}/capacity-cost/sync-aws` using an IAM credential with `ce:GetCostAndUsage`. | `remediation_executions` & `audit_logs` record `SUCCEEDED` with `before_state`/`after_state`; `aws_cost_snapshots` populates real USD spend. |
| **W3.5** Calibrate Risk & Anomaly heuristics | Once `>= 10` linked `deployment_risk_checks` per environment exist, review `calibrationSummary` in `DeploymentRiskService` and tune factor weights; tune `MetricDetector` `3σ` / minimum-delta bounds against 7 days of real Prometheus traces. | Risk tiers match observed failure rates; false-positive anomaly notifications stay below target noise budget. |

---

### Workstream 4 — E2E Test Expansion & Scheduled Reliability Loops

**Objective:** Close the gap between Phase 1 browser tests and Phase 2 capabilities, and automate on-demand checks.

| Task | Exact Action / Target | Verification & Done Criteria |
|---|---|---|
| **W4.1** Expand Selenium E2E suite | Add Phase 2 specs under `tests/` (complementing `test_login.py`, `test_dashboard.py`, `test_monitoring.py`) covering: Notification Center tool tabs + AI Rescue refresh, Incident Investigation + Guided Remediation approval gate, Live Operations Timeline/Correlation/Capacity-Cost/SLOs, Pre-Deploy Risk check saving, and Copilot project-scoped queries. | `pytest tests/` passes end-to-end against `./start.sh` stack. |
| **W4.2** Scheduled Blackbox SLO probing | Add a `@Scheduled` job in `observability-service` (or `core-service` via internal/shared Blackbox probe) to periodically probe `slo_objectives` rows where `probe_url IS NOT NULL` and persist evaluations + breach attributions automatically. | Probe SLOs update without manual `Start Probing` clicks in `BlackboxMonitoring.tsx`. |
| **W4.3** Scheduled AI drift monitoring | Add a scheduled check calling `ai-service` `/api/v1/ai/drift-check` on recent production logs; emit an admin `SYSTEM_ALERT` notification if `drift_status == "DRIFT_DETECTED"` and document the runbook for executing `ai-service/retrain_job.py`. | Drift alerts surface in Notification Center and `AdminDashboard.tsx` automatically. |

---

### Workstream 5 — Phase 3 AI Evolution *(Post-Academic / Future)*

- [ ] **RAG-Grounded Copilot & Runbook Synthesis:** Index resolved `incidents`, `incident_investigations`, `remediation_executions`, and markdown runbooks into a local vector store inside `ai-service` so `/chat` and `/analyze-error` ground answers in team-specific post-mortems rather than static taxonomies alone.
- [ ] **Automated Continuous Retraining Pipeline:** Connect `retrain_job.py` to human-reviewed feedback from Notification Center / Incident Investigations with automated ONNX INT8 export (`export_onnx.py`) and accuracy regression gating (`evaluation_report.json`) before promoting weights.
- [ ] **Real-Time Log-Watcher Stream Triage:** Hook severe log bursts from `log-watcher-service` SSE streams directly into `LogIngestService` / `ErrorNotificationAiService` and `IncidentCorrelationService` for sub-second pod crash detection.

---

## 7. Reference: Phase 2 Academic Scope Mapping

For academic reporting (`AJC25MCA-2035`), every roadmap step above maps 1:1 to the formal Phase 2 specification:

| Abstract Module | Roadmap Step | Primary Services Involved |
|---|---|---|
| Module 1 – Intelligent Incident Analysis | Step 2 | `core-service`, `observability-service`, `ai-service` |
| Module 2 – Deployment Intelligence & Recommendations | Step 3 | `core-service`, `observability-service`, `ai-service`, Prometheus |
| Module 3 – Unified Operational Insights | Step 2 | `observability-service`, `log-watcher-service`, Loki, Prometheus |
| Module 4 – Anomaly Detection & Predictive Monitoring | Step 4 | `ai-service`, `observability-service`, Prometheus |
| Module 5 – AI Operations Assistant | Step 5 | `ai-service`, `observability-service`, `core-service` (RBAC) |
| Module 6 – Intelligent Alert Correlation | Step 6 | `observability-service`, `ai-service`, Prometheus Alertmanager |
| Module 7 – Guided Remediation & Runbook Assistant | Step 7 | `ai-service`, `core-service`, Kubernetes/Docker APIs |
| Module 8 – Infrastructure Capacity & Cost Optimization | Step 8 | `ai-service`, `observability-service`, Prometheus, AWS Cost API |
| Module 9 – Service Health & SLO Insights | Step 9 | `observability-service`, Prometheus, Grafana |
