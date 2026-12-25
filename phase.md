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

Tool pages expose the raw evidence. The Notification Center brings failures together for triage, and Incident Management handles recovery.

1. **Inspect the source.** Use GitHub Activity, Kubernetes, Docker, Blackbox Probes, Deployments or System Logs to inspect logs, telemetry and resource state.
2. **Triage in the Notification Center.** For events routed through [ErrorNotificationAiService](backend/shared-lib/src/main/java/com/opspilot/service/ErrorNotificationAiService.java), the service normalizes the source, fills missing diagnosis and remediation fields using AI or fallback guidance, then saves the notification. Select **Generate AI Rescue** or **Refresh AI Rescue** to request analysis. Follow the source link for raw evidence or **Investigate incident** when both project and incident IDs are available.
3. **Review and approve a rescue.** In Incident Management, review the matched runbook, target and expected impact. `RemediationService` checks authorization and explicit approval before execution and records the outcome in `remediation_executions` and `audit_logs`.

**Coverage gap.** The diagram shows the target workflow. Generic webhook logs, repository webhook failures, Blackbox failures, SLO breaches and scheduled Kubernetes pod checks still need work to reach the inbox consistently. Workstream 2 tracks these paths and the direct link to Guided Remediation.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Tool Signal Sources (Phase 1 + 2)                    │
│  GitHub Actions / Git · Kubernetes · Docker · Blackbox · Logs · Deploys │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ Failure / Anomaly Event
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│       Notification pipeline (core-service + observability-service)      │
│     Normalize source ─▶ AI analysis or fallback ─▶ Save notification    │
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
| **Frontend** | React, TypeScript, Tailwind CSS (Nginx ingress on `:80` / `:8080`); Unified Notification Center, Operational Timeline (`OperationalInsights.tsx`), Pre-Deploy Risk (`DeploymentRisk.tsx`), Predictive Anomalies (`PredictiveAnomalyPanel.tsx`), Alert Correlation (`AlertCorrelationPanel.tsx`), Guided Remediation (`GuidedRemediation.tsx`), Capacity/Cost (`CapacityCostPanel.tsx`), SLOs (`SourceReliability.tsx`, `BlackboxMonitoring.tsx`), AI Copilot with tool traces and approval controls, and Admin AI Drift view | Selenium E2E coverage for Phase 2 workflows; direct remediation deep-links from Notification Center |
| **Core Backend** | Spring Boot `core-service` (`:8082`) — Auth/RBAC, Projects, CI/CD, Deployments, Incidents, K8s; `InvestigationService`, `DeploymentRiskService`, `MetricDetector`/`AnomalyRecorder`, `IncidentCorrelationService`, `RemediationService`, `AwsCostService`, `SloService` (Flyway `V1`–`V34`) | Scheduled K8s pod failure watcher; production alert-rule threshold calibration; live cluster/Docker/AWS IAM validation |
| **Observability Backend** | Spring Boot `observability-service` (`:8083`) — Metrics, Loki queries, Webhooks, Notifications, AI bridge (`ErrorNotificationAiService`, `PipelineAiAnalysisService`, `AiAssistantService`, `AgentToolExecutor`, `CopilotEvidenceSupport`, `LogIngestService` batch classification) | Route `GenericWebhookIngestController` severe logs, `BlackboxService` failures, and `SloService` breaches through `ErrorNotificationAiService`; scheduled Blackbox SLO probing |
| **Log Streaming** | Spring Boot `log-watcher-service` (`:8084`) — Real-time K8s pod log SSE | Stream severe pod log patterns directly into notification + incident correlation |
| **AI Microservice** | Python FastAPI `ai-service` (`:8086`) — `OpsPilot-NeuralTransformer-v2` (ONNX INT8, 15 classes), `AIOpsSeq2SeqTransformer` and a hybrid planner with optional Ollama (`/agent`, `/health`, `/model-info`, `/metrics`, `/drift-check`, `/diagnose`, `/analyze-pipeline`, `/analyze-error`, `/chat`, `/classify`, `/classify/batch`) | Verify live Ollama tool calls and fallback in Compose, schedule drift checks and add retrieval over resolved incidents and runbooks |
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

- [x] **Step 1 — GitHub Actions, commit and pull request logs, and the AI notification inbox** *(Baseline completed 2026-12-09, remaining sources in Workstream 2)*
- [x] **Step 2 — Intelligent Incident Analysis & Unified Operational Insights** *(Modules 1 & 3, verified 2026-12-16)*
- [x] **Step 3 — Deployment Intelligence & Pre-Deploy Risk Recommendations** *(Module 2 — implemented)*
- [x] **Step 4 — Anomaly Detection & Predictive Monitoring** *(Module 4 — implemented)*
- [x] **Step 5 — Project-scoped Copilot and hybrid AI agent** *(Module 5 — agent added 2026-12-17)*
- [x] **Step 6 — Intelligent Alert Correlation & Noise Reduction** *(Module 6 — implemented)*
- [x] **Step 7 — Guided Remediation & Runbook Assistant (Human-Approved Rescue)** *(Module 7 — implemented)*
- [x] **Step 8 — Infrastructure Capacity & Cost Optimization** *(Module 8 — implemented)*
- [x] **Step 9 — Service Health & SLO / Error-Budget Insights** *(Module 9 — implemented)*

---

### Implementation checkpoint · 21 December 2026

The Phase 2 baseline (`6991ff6`, 17 December) covers Steps 1–9 and migrations V1–V34. **Workstream 2 is next.** Start by mapping each alert type to its source so users can find errors in the correct inbox tab even when the message omits the tool name.

Since the baseline, Copilot gained a multi-step agent and optional Ollama support. The [landing page](frontend/src/pages/LandingPage.tsx) now pairs an interactive deployment walkthrough with sample logs and a timeline. The landing and sign-in pages share a theme preference. The canvas emblem and particles respond to pointer movement and scrolling, respect reduced motion and pause offscreen. These previews use [sample data](frontend/src/lib/landingDemo.ts).

| Step | Available now | Remaining work |
|---|---|---|
| 1 | The inbox groups related notifications by incident, filters by tool and supports on-demand AI analysis. | Complete source mapping, automatic delivery and direct remediation navigation (W2.1–W2.6). |
| 2 | Open linked incidents in the inbox, page through project history, inspect automatic reports and request a fresh investigation. | Verify live log ingestion and notification delivery. Older notices without incident IDs retain project navigation. |
| 3 | Live Operations and the project deployment dialog share an authorized risk endpoint (`GET /api/v1/projects/{projectId}/deployments/risk`). `DeploymentRiskService` emits itemized `factors`, historical failure rates, rollout strategies, and empirical `calibration` / `calibrationSummary` metrics (Laplace-smoothed tier rates & sample-size guidance). Users can save pre-deploy risk checks (`POST /api/v1/projects/{projectId}/deployments/risk/checks`) that link once to the next matching completed manual deployment and surface in `DeploymentRisk.tsx`. | Calibrate production heuristic weights against real cluster outcomes once >=10 linked checks per environment accumulate. |
| 4 | Prometheus scans compare CPU, memory, network egress, HTTP 5xx rates and latency against distinct minute-aligned baseline observations. Active project anomaly incidents (`OPEN`, `INVESTIGATING`, `MITIGATED`) persist stable signal+condition state via Flyway [V30](backend/shared-lib/src/main/resources/db/migration/V30__incident_anomaly_signals.sql), emit enriched Metrics notifications, and expose learned baselines, `3σ` thresholds, linear slope saturation ETAs, and active signals via `GET /api/v1/projects/{projectId}/anomalies` (`AnomalyMonitoringController` + `PredictiveAnomalyPanel.tsx`). | Tune per-service baseline sigma multipliers against live production traffic traces. |
| 5 | Copilot checks project access, retrieves scoped evidence and offers a hybrid agent for workspace questions. The drawer can show tool results and actions awaiting approval. | Verify live Ollama and fallback behavior, project labels, pod phases and the full proposal flow from the drawer. |
| 6 | Cross-tool alert correlation (`IncidentCorrelationService`, Flyway [V31](backend/shared-lib/src/main/resources/db/migration/V31__alert_correlation_intelligence.sql)) carries `environment` and `service` identifiers, groups cross-tool failure signals within configurable project windows without merging across environments, scores blast radius (`SERVICE` / `ENVIRONMENT` / `PROJECT_WIDE`) with configurable critical services and weights, persists `alert_recurrence_stats`, and exposes `GET /api/v1/projects/{projectId}/alert-correlation` and `PUT /api/v1/projects/{projectId}/alert-correlation/config` (`AlertCorrelationController` + `AlertCorrelationPanel.tsx` in Live Operations). | Validate alert metadata labels across live webhook producers. |
| 7 | `RemediationService` (Flyway [V32](backend/shared-lib/src/main/resources/db/migration/V32__guided_remediation.sql)) matches incident symptoms and project integrations to runbooks with expected impact and required role, enforces explicit human approval and owner/DevOps/Admin authorization before executing Kubernetes pod restart or deployment scaling (`KubernetesConnector` / `ApiClient`), Docker container restart/start (`DockerConnector`), CI/CD workflow reruns (`CicdConnector`), or deployment rollbacks, and records before/after states in `remediation_executions` and `audit_logs` (`GuidedRemediation.tsx`). | Verify live execution against target cluster/Docker/GitHub credentials. |
| 8 | `AwsCostService` and `CapacityCostController` (Flyway [V33](backend/shared-lib/src/main/resources/db/migration/V33__capacity_cost_optimization.sql)) ingest AWS Cost Explorer `GetCostAndUsage` snapshots via SigV4 (`POST /api/v1/projects/{projectId}/capacity-cost/sync-aws`) or billing imports (`/import`), pair 30-day/projected USD spend with 7-day utilization signals, and surface advisory right-sizing and savings estimates (`CapacityCostPanel.tsx`). | Connect live AWS IAM credentials with `ce:GetCostAndUsage` permission in target environment. |
| 9 | `SloService` and `SloController` (Flyway [V34](backend/shared-lib/src/main/resources/db/migration/V34__slo_objectives_and_breaches.sql)) persist availability, latency, and max error-rate objectives (`slo_objectives`), evaluate Prometheus HTTP request metrics and Blackbox probe samples (`/api/v1/projects/{projectId}/slos`), and automatically attribute breaches to recent deployments, active incidents, and commits (`slo_breach_attributions`) in `SourceReliability.tsx` and `BlackboxMonitoring.tsx`. | Connect breach notifications (W2.4), validate live HTTP labels and schedule probe evaluations (W4.2). |

#### Targeted verification · 21 December 2026

All 88 tests below passed against `dd7fde9`. The Java test uses a mock AI endpoint and the drawer test mocks the incident API. Live Ollama inference and provider execution remain open in Workstream 3. The full baseline results from 17 December are recorded under Step 2 and Workstream 1.

| Scope | Command from the repository root | Passed |
|---|---|---|
| Copilot drawer, landing page, pointer movement and authentication UI | `(cd frontend && npm test -- AiCopilotDrawer LandingHero LandingSections AuthPage pointerFlow)` | 53 |
| Copilot routing, access checks and agent responses | `(cd backend && ./mvnw -B --no-transfer-progress -pl observability-service -am -Dtest=AiAssistantServiceTest -Dsurefire.failIfNoSpecifiedTests=false test)` | 13 |
| Neural inference, API, deterministic planner and action proposals with Ollama disabled | `(cd ai-service && OLLAMA_BASE_URL='' .venv/bin/pytest -q test_ai_service.py)` | 22 |

#### Using the new features

- In **Live Operations**, choose a project and select **Browse project history**. The server returns 50 rows at a time, ordered by timestamp, event type and record ID. Each page uses the initial upper time bound. The live snapshot remains separate.
- Expand **Alert correlation, blast radius & recurrence** in **Live Operations** to inspect active incident clusters ranked by blast radius score, review recurring alert counts, and configure the correlation window, blast-radius weight, and critical services.
- Expand **Infrastructure cost & right-sizing** in **Live Operations** to sync AWS Cost Explorer billing snapshots, import billing line items, and review compute right-sizing recommendations.
- Open **Projects → Deployments** to check risk before recording a release, and optionally click **Save pre-deploy check** to snapshot the risk level for the current version, environment and optional service. The form records outcomes and does not run a deployment.
- In **Notification Center**, open **Metrics** or follow an incident link. Toggle **Grouped by incident** to see individual notices. In **Incident Management**, expand **Verify recovery** for read-only log-window verification or use **Guided remediation & runbook rescue** to inspect matched runbooks, enter target parameters, explicitly approve execution, and review the remediation audit log.
- In **Copilot**, ask “Which pods are unhealthy in project #1?” or “Why did pipeline #7 fail?” for resources you can access. With no project selected, try “Hi” to see the workspace available to your account. Step 5 explains how Copilot routes these requests.
- In **Live Operations → Capacity and reliability**, select a registered Docker monitoring source or create persistent **Availability & Latency SLOs**. Breaches automatically link to recent deployments, incidents, and commits. In **Blackbox Probes**, select a project to save and evaluate persistent probe SLO targets with breach attribution.

#### Calculation and data limits

The release score adds up to 50 points for the historical failure fraction, 60 for any high or critical project alert (otherwise 25 for any open alert), 35 for resources outside recognized healthy states and 30 for CPU, memory or network egress at 90% or above. The score caps at 100. Medium starts at 25 and high at 60. Insufficient release history, missing resources or incomplete metrics prevent a low rating. Environment filters use exact label values. Alert scope is project-wide. Pre-deploy risk calibration (Flyway [V29](backend/shared-lib/src/main/resources/db/migration/V29__deployment_risk_checks.sql)) links only the latest prior unconsumed check once per completed manual deployment and excludes unmatched, pending, simulated and historical un-checked releases; scores remain heuristics rather than failure probabilities while sample sizes stay small.

With Prometheus enabled, the core worker checks project-labelled series once a minute. It requires at least 40 distinct minute-aligned earlier observations and five distinct minute-aligned recent one-minute observations (rejecting gaps and deduplicating repeated timestamps). The detector checks deviations above three standard deviations with a minimum change, sustained load and a simple ten-minute linear projection for rising resource usage. Stable signal+condition identities are stored per active incident in `incident_anomaly_signals` so repeats and downgrades do not emit duplicate writes or notifications, while fresh reports reopen after resolution. Treat these results as leads. No infrastructure changes are triggered.

Capacity guidance requires at least 135 valid hourly samples out of 168. The HTTP objective weights non-5xx results by request volume. Each window needs at least 80% hourly coverage, identifiable response statuses and nonzero request volume. A burn rate over 1× means the observed error fraction exceeds the permitted fraction.

Probe budget burn divides the fraction of missed probes by the permitted failure fraction. A failed or slow probe counts once. The window includes returned probe results only.

---

### Step 1 — GitHub Activity, CI/CD Logs & AI Error Notification Mapping
**What was built:**
- **GitHub Activity & CI Intelligence** (`GithubActivity.tsx`, `PipelineDetail.tsx`): Unified tabs for `GitHub Actions Logs`, `Commit Logs`, and `Pull Request Logs`, KPI filter strip, GitHub sync, and commit/PR lifecycle trace drawers.
- **Structured Pipeline Log Inspector**: Job/step breakdown, log section tabs, search, `Errors Only` toggle, and error highlighting.
- **AI Error Mapping** (`POST /api/v1/ai/analyze-pipeline`, `POST /api/v1/ai/analyze-error`, `ErrorNotificationAiService.java`): Classifies CI/CD, Git, Docker, Kubernetes, Blackbox, dependency, lint/typecheck, auth, and runtime errors into **How the error occurred** and **How to rectify it**.
- **Unified Notification Center** (`NotificationCenter.tsx`, `POST /api/v1/notifications/{id}/analyze`): Tool-filtered error inbox (`All Alerts`, `CI/CD & Git`, `Kubernetes`, `Docker`, `Probes`, `Logs & Alerts`, `Metrics`, `Deployments`) with inline AI diagnosis and deep links.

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

The [Copilot drawer](frontend/src/components/AiCopilotDrawer.tsx) sends the prompt, selected project ID when available and up to six prior messages to `POST /api/v1/ai/query`. [AiAssistantService](backend/observability-service/src/main/java/com/opspilot/service/AiAssistantService.java) chooses the route.

- **Scoped questions.** An explicit incident, pipeline, deployment or project ID selects a dedicated handler. A project selected in the drawer counts as an explicit ID. These handlers check access and retrieve evidence directly. Live telemetry questions without enough context can prompt for an ID.
- **Workspace questions.** For requests that reach the agent, the backend sends an authorized workspace summary and tool definitions to `POST /api/v1/ai/agent` on `ai-service`. It allows up to four requests, including at most three tool calls. [AgentToolExecutor](backend/observability-service/src/main/java/com/opspilot/service/AgentToolExecutor.java) checks access and provides ten read-only tools covering projects, metrics, pods, redacted logs, SLOs, costs, incidents, pipelines and deployments.
- **Action proposals.** The drawer displays returned `agentSteps` and `actionProposals`. **Approve & Execute** submits an investigation or remediation to the existing incident API. Remediation still requires Step 7 authorization and auditing.

#### Optional Ollama runtime

The [AI image](ai-service/Dockerfile) includes [agent.py](ai-service/agent.py). [Docker Compose](docker-compose.yml) connects to a separately running Ollama instance using the defaults in [.env.example](.env.example).

| Setting | Compose default | Purpose |
|---|---|---|
| `OLLAMA_BASE_URL` | `http://host.docker.internal:11434` | Reach the host daemon from the container. Running Python directly defaults to `http://127.0.0.1:11434`. |
| `OLLAMA_MODEL` | `qwen2.5:1.5b` | Preferred model. The agent may select another installed model if this one is missing. |
| `OLLAMA_TIMEOUT_SECONDS` | `15` | Timeout for a model chat request. |

Check `GET /api/v1/ai/health` for neural engine readiness (`ready`) and the separate `ollama_ready`, `ollama_model` and `agent_mode` fields. `GET /api/v1/ai/model-info` reports `agent_runtime`. If Ollama is unavailable, the Python agent uses its deterministic planner with the local classifier. If `ai-service` itself is unreachable, the Java service can still return a workspace summary.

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

## 6. Execution Plan

| Workstream | Status | Next milestone |
|---|---|---|
| W1 · Baseline | Complete | Steps 1–9 and migrations V1–V34 committed in `6991ff6`. |
| W2 · Notification coverage | Complete (local + PG15) | W2.1–W2.6 implemented and verified (709 backend, 297 frontend, 24 AI, PG15 cross-JVM). |
| W3 · Live verification | Partial (`W3.1` done, `W3.2` config valid) | Run `./start.sh --build` smoke test and live Prometheus/Ollama/provider checks. |
| W4 · End-to-end tests and scheduled checks | Partial (`W4.2`/`W4.3` opt-in code done) | Expand and execute Selenium E2E against `./start.sh`; enable opt-in schedulers in target env. |
| W5 · Phase 3 | Future | Add retrieval over past incidents, reviewed retraining and streaming log triage. |

### Workstream 1 — Toolchain Repair, Hygiene & Phase 2 Baseline Commit *(Completed 2026-12-17)*

**Objective:** Lock in a clean, reproducible commit for Steps 3–9 (`V31`–`V34`) and restore all local test runners in `/home/jestin/Projects/OpsPilot`.

| Task | Exact Action / Target | Done Criteria |
|---|---|---|
| **W1.1** Clean stray workspace artifacts | [x] Removed stray 0-byte root files (`frontend@0.0.0`, `vite`) and kept `ai-service/data/raw/ZooKeeper_structured.csv` alongside sibling raw LogHub CSVs. | `git status` contains only intended project source, data, migration, test, and doc files. |
| **W1.2** Repair `ai-service/.venv` | [x] Updated 39 wrapper/activate scripts in `ai-service/.venv/bin/` from stale `/mnt/Data/OpsPilot/ai-service/.venv` paths to `/home/jestin/Projects/OpsPilot/ai-service/.venv`. | `ai-service/.venv/bin/pytest -q` executes and passes (`20 passed`). |
| **W1.3** Run full local verification gate | [x] Verified:<br>1. `cd frontend && npm run lint && npm run build && npm test` (`oxlint` 0 errors, `2,677` modules built, `33` files / `228` tests passed)<br>2. `cd backend && ./mvnw -B --no-transfer-progress test` (`576` tests passed: `241` + `179` + `136` + `20`)<br>3. `cd ai-service && .venv/bin/pytest -q` (`20` tests passed)<br>4. `python3 verification/scripts/phase2_investigations.py` (V1–V34 + live PostgreSQL/Prometheus/ONNX check passed) | Zero lint/build errors; all unit tests and the disposable PostgreSQL + Prometheus + `ai-service` acceptance script pass. |
| **W1.4** Commit Phase 2 sprint | [x] Committed the verified Phase 2 baseline (`Steps 1–9`, `V31`–`V34`, updated `phase.md`, `README.md`, and `summary.md`). | Clean `git status` on `main` before starting Workstream 2. |

---

### Workstream 2 — Complete Notification Center coverage

`InAppNotificationChannel` explicitly tags `HIGH_CPU` and `HIGH_MEMORY` as `PROMETHEUS`. For other alert types, the shared service can infer a source from the message. Start with W2.1 so routing remains consistent when a producer changes its wording.

| Task | Files & Exact Change | Verification & Done Criteria |
|---|---|---|
| **W2.1** Normalize `sourceType` in `InAppNotificationChannel` | In [InAppNotificationChannel.java](backend/core-service/src/main/java/com/opspilot/notification/InAppNotificationChannel.java#L38-L51), map `alert.getEventType()` directly to canonical `sourceType` (`POD_CRASHED`, `OOMKILLED`, `CRASHLOOPBACKOFF` → `KUBERNETES`; `CONTAINER_EXITED` → `DOCKER`; `BLACKBOX_DOWN`, `HEALTH_CHECK_FAILURE` → `BLACKBOX`; `PIPELINE_FAILED` → `GITHUB_ACTIONS`; `DEPLOYMENT_FAILED` → `DEPLOYMENT`; `HIGH_CPU`, `HIGH_MEMORY`, `METRIC_ANOMALY` → `PROMETHEUS`; `REPEATED_ERROR_LOGS` → `SYSTEM_LOGS`) before calling `ErrorNotificationAiService.enrichAndSaveNotification(...)`. | Extend `InAppNotificationChannel` / `ErrorNotificationAiServiceTest` to verify every `eventType` lands in the right `NotificationCenter.tsx` tab. |
| **W2.2** Route generic webhook logs through `LogIngestService` | Update [GenericWebhookIngestController.java](backend/observability-service/src/main/java/com/opspilot/controller/GenericWebhookIngestController.java#L68-L105) to map parsed entries to `LogEntry` and call `LogIngestService.ingest(...)` (when `source.getProject()` is present) instead of raw `logRepository.save(...)`, and queue severe bursts via `AlertEvaluator` / `ErrorNotificationAiService`. | Severe webhook logs receive secret masking (`CredentialMasker`), neural `ai_category` tagging, and SSE `LogHub` broadcast. |
| **W2.3** Enrich webhook notifications in `WebhookController` | In [WebhookController.java](backend/observability-service/src/main/java/com/opspilot/controller/WebhookController.java#L146-L152), route error/failure notifications through `ErrorNotificationAiService` (with `projectId`, normalized `sourceType`, and `title`) and avoid creating noisy `SYSTEM_ALERT` notifications for non-error `push` events unless flagged as `INFO` activity. | Failed GitHub/GitLab webhook deliveries produce `GITHUB_ACTIONS` notifications with `aiExplanation` & `aiRemediation`. |
| **W2.4** Emit notifications on Blackbox probe failures & SLO breaches | 1. In [BlackboxController.java](backend/observability-service/src/main/java/com/opspilot/controller/BlackboxController.java) / [BlackboxService.java](backend/observability-service/src/main/java/com/opspilot/service/BlackboxService.java), accept optional `projectId` (authorized via `ProjectAccess`) and, when a probe returns `UNREACHABLE` (`success == 0.0`) or HTTP `>= 500`, emit a cooldown-deduplicated `BLACKBOX` notification via `ErrorNotificationAiService`.<br>2. In [SloService.java](backend/core-service/src/main/java/com/opspilot/service/SloService.java#L239-L307) (`recordAttributedBreach`), emit a deduplicated `SLO_BREACH` notification (`BLACKBOX` if `probeUrl != null`, else `PROMETHEUS`) linked to `attributedIncidentId` when a new breach row is inserted. | Probe failures and new SLO breaches appear in Notification Center with AI root cause, rescue steps, and `/blackbox` or `/operations` deep links; repeated failures within the cooldown window do not spam. |
| **W2.5** Scheduled Kubernetes pod failure watcher | Add a scheduled watcher in `core-service` (guarded by `KUBERNETES_ENABLED=true` or active `ProviderType.KUBERNETES` integrations) using [KubernetesService.java](backend/core-service/src/main/java/com/opspilot/service/KubernetesService.java) / [KubernetesConnector.java](backend/shared-lib/src/main/java/com/opspilot/connector/impl/KubernetesConnector.java) to detect `CrashLoopBackOff`, `OOMKilled`, and `Failed` pods and queue deduplicated `POD_CRASHED` / `OOMKILLED` alerts via `AlertEvaluator` → `AlertCorrelationQueue`. | Failing cluster pods automatically create correlated incidents and `KUBERNETES` AI-enriched notifications without waiting for manual UI opens. |
| **W2.6** Direct remediation link from Notification Center | In [NotificationCenter.tsx](frontend/src/pages/NotificationCenter.tsx#L590-L620), surface a clear **Open Guided Remediation →** CTA when `selected.incidentId && selected.projectId` is present (in addition to `Investigate incident #...` and `Fix with AI Copilot`). | Clicking from a Notification Center error card opens the incident drawer with `GuidedRemediation` ready. |

#### Workstream 2 checkpoint · 24 December 2026

All W2.1–W2.6 paths, all seven follow-up engineering issues, isolated 9-service Docker Compose checks (fresh `V1`–`V35` and upgraded `V34 -> V35`), headless Chromium E2E checks (`8/8`), and Priority 4 audit fixes are implemented and verified locally (uncommitted working tree). During cross-JVM PostgreSQL 15 verification, Spring Security was found blocking `POST /api/v1/ingest/webhook/{sourceId}` before `GenericWebhookIngestController` could check per-source auth; [SecurityConfig.java](backend/shared-lib/src/main/java/com/opspilot/config/SecurityConfig.java) now permits only `POST /api/ingest/webhook/*` and `POST /api/v1/ingest/webhook/*` (keeping `GET` and other ingest routes protected). [ErrorNotificationAiService.java](backend/shared-lib/src/main/java/com/opspilot/service/ErrorNotificationAiService.java) now masks `title`, `message`, and `logs`, preserves `GITLAB`/`GITLAB_CI`/`JENKINS` identity, truncates columns safely (`1024` msg / `512` title), and strips source/project/resource names before keyword fallback classification.

| Task | Status | Key evidence |
|---|---|---|
| **W2.1** `sourceType` mapping | **PASS** (unit/component) | `InAppNotificationChannelTest` (29), `ErrorNotificationAiServiceTest` (33), `NotificationCenter.test.tsx` (26) |
| **W2.2** Generic webhook → alert → inbox | **PASS** (unit + H2 + PG15 cross-JVM) | `GenericWebhookIngestControllerTest` (9), `IngestSecurityIntegrationTest` (7), `LogMetricAlertEvaluatorJpaTest` (7), `LogMetricAlertEvaluatorTest` (3), `WebhookAlertDeliveryIntegrationTest` (5), PG15 `verify_pg15_w2.py` (`webhook:1` rollback, retry, `SYSTEM_LOGS` `notice=2` → `incident=2`, outsider `403`, re-analysis preserves `SYSTEM_LOGS`) |
| **W2.3** CI webhook ownership & single diagnosis | **PASS** (unit/component) | `GitHubWebhookAuthTest` (28), `PipelineAiAnalysisServiceTest` (4), `NotificationCenter.test.tsx` (`GITLAB_CI`/`JENKINS` → `/pipelines/{runId}`, `GITHUB_ACTIONS` → `/github`) |
| **W2.4** Blackbox failures & SLO breaches | **PASS** (unit/component + PG15) | `BlackboxServiceTest` (4), `BlackboxMonitoring.test.tsx` (2), `SloServiceTest` (4), PG15 `SLO_BREACH` `BLACKBOX` `notice=3` → `incident=2` |
| **W2.5** Scheduled K8s pod watcher | **PASS** (unit; live cluster pending) | `KubernetesPodHealthMonitorTest` (3) + `SchedulingConfig` (`@EnableScheduling` added to `core-service`) |
| **W2.6** Guided Remediation deep link | **PASS** (component) | `NotificationCenter.test.tsx` (26), `IncidentManagement.test.tsx` (3) |

**Verification snapshot (24 December 2026 — post-audit final):**
- Backend Maven (`./mvnw -B --no-transfer-progress test`): **727 passed, 0 failed, 0 errors, 0 skipped** (`shared-lib`: 281, `core-service`: 223, `observability-service`: 202, `log-watcher-service`: 21).
- Frontend: `oxlint` 0 warnings / 0 errors (184 files), `tsc -b && vite build` PASS (3150 modules), Vitest **40 files / 298 passed**.
- AI service (`OLLAMA_BASE_URL='' .venv/bin/pytest -q test_ai_service.py`): **24 passed**, 2 warnings (pre-existing uncommitted 22-class model edits preserved).
- [phase2_investigations.py](verification/scripts/phase2_investigations.py): **PASS** (PG15 `V1`–`V35`, calibrated `V35` thresholds `HIGH_CPU=85` / `HIGH_MEMORY=536870912`, Prometheus, 22-class ONNX `ai-service`, rollback/retry, Steps 6–9, Copilot RBAC).
- Isolated 9-service Docker Compose check (`opspilot-p2-iso`, auto-removed): **PASS** (upgraded DB `V34 -> V35` preserving custom `HIGH_CPU=72`, fresh DB `V1`–`V35`, `/api/v1/auth/me -> 404`, Blackbox `HTTP/2.0` fix, webhook → correlation → `SYSTEM_LOGS` → AI Rescue via Nginx, remediation guards, AI outage fallback + recovery).
- Headless Chromium W3C WebDriver E2E: **8/8 PASS** (auth redirect/login, Notification Center filter/group/search, AI Rescue refresh preserving `SYSTEM_LOGS`, Guided Remediation deep link + approval gate, Live Operations Risk/SLO/Capacity panels, Copilot + AI outage fallback, mobile `390x844` `overflow=0px`, outsider isolation).

**Priority 4 audit fixes included:** `GlobalExceptionHandler` (`404` on `NoResourceFoundException`), `GenericPollingScheduler` (SSRF check, HTTP timeouts, secret masking, safe error logging), `LogSourceController` (project-scoped status lookup, `404` errors, `POLL` URL validation), `NotificationDispatcher` (skip `IN_APP` retry with `context=null`), `SchedulingConfig` (3-thread pool), `blackbox.yml` (`HTTP/2.0`), `docker-compose.yml` (`PROMETHEUS_URL` env override), and `NotificationCenter.tsx` (stable poll callback & stale-poll guard after AI Rescue).

**Remaining external blockers:** Live external Kubernetes cluster, live Docker daemon remediation, live AWS Cost Explorer IAM credentials, live Ollama runtime in Compose, and 7-day production Prometheus/risk-check calibration.

---

### Workstream 3 — Production Calibration & Live Stack Verification

**Objective:** Replace development-only seed values and validate the full Docker Compose stack against live infrastructure credentials.

| Task | Exact Action / Target | Verification & Done Criteria |
|---|---|---|
| **W3.1** Calibrate seeded alert thresholds | **Implemented & PG15-verified.** Added [V35__calibrate_default_alert_rules.sql](backend/shared-lib/src/main/resources/db/migration/V35__calibrate_default_alert_rules.sql) updating only untouched V10 global defaults (`threshold = 1`): `HIGH_CPU` → `85`, `HIGH_MEMORY` → `536870912` (512 MiB), preserving user overrides and scoped rules. | Verified in `CalibratedAlertThresholdTest` (2) and PG15 (`V1`–`V35`: `HIGH_CPU=85`, `HIGH_MEMORY=536870912`). |
| **W3.2** Full-stack `docker compose` smoke test | **Config validated (`docker compose config --quiet` passed after removing duplicate `OPSPILOT_AI_SERVICE_URL` in [docker-compose.yml](docker-compose.yml)); live `./start.sh --build` smoke test pending.** | Gateway responds `200` on `http://127.0.0.1:80` and `/api/v1/auth/health`; `/api/v1/ai/health` reports `ready: true`. |
| **W3.3** Validate live Prometheus label coverage | Verify target cluster scrapes emit `project`, `environment`, `source`, `kube_pod_status_phase`, and HTTP request/latency metrics required by `ProjectMetrics`, `MetricDetector`, `CopilotEvidenceSupport`, and `SloService`. | `GET /api/v1/projects/{id}/anomalies`, `GET /api/v1/projects/{id}/slos`, and Copilot pod/CPU queries show the expected project data. Verify that missing series are reported as unavailable. |
| **W3.4** Validate live Remediation & AWS Cost Explorer | Use isolated test resources for one approved runbook per provider (`K8S_RESTART_POD` / `K8S_SCALE_DEPLOYMENT`, `DOCKER_RESTART_CONTAINER`, `PIPELINE_RERUN`) via `POST /api/v1/incidents/{id}/remediations/execute`, and run `POST /api/v1/projects/{id}/capacity-cost/sync-aws` using an IAM credential with `ce:GetCostAndUsage`. | `remediation_executions` & `audit_logs` record `SUCCEEDED` with `before_state`/`after_state`; `aws_cost_snapshots` populates real USD spend. |
| **W3.5** Calibrate Risk & Anomaly heuristics | Once `>= 10` linked `deployment_risk_checks` per environment exist, review `calibrationSummary` in `DeploymentRiskService` and tune factor weights; tune `MetricDetector` `3σ` / minimum-delta bounds against 7 days of real Prometheus traces. | Risk tiers match observed failure rates; false-positive anomaly notifications stay below target noise budget. |
| **W3.6** Verify the Copilot agent in Compose | Ask a workspace question with no selected project. Check the active model and a tool response with Ollama reachable, then repeat with Ollama unavailable. Also test a scoped request and a denied project. | Verify the reported runtime, allowed evidence and fallback response. Confirm that a denied request reveals no project data and a proposed action waits for approval. |

---

### Workstream 4 — E2E Test Expansion & Scheduled Reliability Loops

**Objective:** Close the gap between Phase 1 browser tests and Phase 2 capabilities, and automate on-demand checks.

| Task | Exact Action / Target | Verification & Done Criteria |
|---|---|---|
| **W4.1** Expand Selenium E2E suite | Add Phase 2 specs under `tests/` for inbox filters, AI Rescue refresh, incident investigation, remediation approval, Live Operations panels and saving pre-deploy risk checks. Cover scoped Copilot queries, workspace tool traces and action approval. | `pytest tests/` passes end-to-end against `./start.sh` stack. |
| **W4.2** Scheduled Blackbox SLO probing | **Implemented (opt-in, unit-tested).** Added [ScheduledProbeSloEvaluator.java](backend/core-service/src/main/java/com/opspilot/service/ScheduledProbeSloEvaluator.java) (`opspilot.slo.scheduled-probe-enabled=false` default, `300000` ms) validating `PublicUrls.requirePublic`, skipping missing metrics, and delegating to `SloService.evaluateScheduledProbeSamples(...)`. | Verified in `ScheduledProbeSloEvaluatorTest` (2); enable against live Blackbox Exporter for runtime verification. |
| **W4.3** Scheduled AI drift monitoring | **Implemented (opt-in, unit-tested).** Added [AiDriftMonitorScheduler.java](backend/observability-service/src/main/java/com/opspilot/scheduler/AiDriftMonitorScheduler.java) (`opspilot.ai.drift-monitor-enabled=false` default, `3600000` ms, 6h cooldown) + `AiAssistantService.checkGlobalDriftForScheduler()` emitting platform-wide `SYSTEM_ALERT` only on `DRIFT_DETECTED` with redacted stats and `retrain_job.py` pointer. | Verified in `AiDriftMonitorSchedulerTest` (2); enable against live `ai-service` for runtime verification. |

---

### Workstream 5 — Phase 3 AI Evolution *(Post-Academic / Future)*

- [ ] **RAG-Grounded Copilot & Runbook Synthesis:** Index resolved `incidents`, `incident_investigations`, `remediation_executions`, and markdown runbooks into a local vector store inside `ai-service` so `/chat` and `/analyze-error` ground answers in team-specific post-mortems rather than static taxonomies alone.
- [ ] **Automated Continuous Retraining Pipeline:** Connect `retrain_job.py` to human-reviewed feedback from Notification Center / Incident Investigations with automated ONNX INT8 export (`export_onnx.py`) and accuracy regression gating (`evaluation_report.json`) before promoting weights.
- [ ] **Real-Time Log-Watcher Stream Triage:** Hook severe log bursts from `log-watcher-service` SSE streams directly into `LogIngestService` / `ErrorNotificationAiService` and `IncidentCorrelationService` for sub-second pod crash detection.

---

## 7. Reference: Phase 2 Academic Scope Mapping

For `AJC25MCA-2035`, Step 1 provides the shared notification inbox. Step 2 covers Modules 1 and 3, Step 3 covers Module 2 and Steps 4–9 follow the module numbering.

| Abstract Module | Roadmap Step | Primary Services Involved |
|---|---|---|
| Module 1 – Intelligent Incident Analysis | Step 2 | `core-service` (`InvestigationService`), PostgreSQL, Prometheus |
| Module 2 – Deployment Intelligence & Recommendations | Step 3 | `core-service` (`DeploymentRiskService`), PostgreSQL, Prometheus |
| Module 3 – Unified Operational Insights | Step 2 | `core-service` (`ProjectTimelineController`), PostgreSQL |
| Module 4 – Anomaly Detection & Predictive Monitoring | Step 4 | `core-service` (`MetricDetector`, `AnomalyRecorder`), Prometheus |
| Module 5 – AI Operations Assistant | Step 5 | `observability-service` (`AiAssistantService`, `AgentToolExecutor`), `ai-service`, optional Ollama |
| Module 6 – Intelligent Alert Correlation | Step 6 | `core-service` (`IncidentCorrelationService`), PostgreSQL |
| Module 7 – Guided Remediation & Runbook Assistant | Step 7 | `core-service` (`RemediationService`), Kubernetes, Docker and CI/CD connectors |
| Module 8 – Infrastructure Capacity & Cost Optimization | Step 8 | `core-service` (`AwsCostService`), Prometheus, AWS Cost Explorer |
| Module 9 – Service Health & SLO Insights | Step 9 | `core-service` (`SloService`), Prometheus, Blackbox probe samples |
