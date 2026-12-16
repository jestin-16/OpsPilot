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
3. **Guided Rescue = Safe Execution (Upcoming in Step 7)**
   Instead of stopping at text advice, the AI remediation suggestions connect to human-approved runbooks and safe operational actions (restart pod, rollback deployment, scale replicas, inspect config) with full audit logging.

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

| Layer | Implemented in OpsPilot | Target Phase 2 Additions |
|---|---|---|
| **Frontend** | React, TypeScript, Tailwind CSS (Nginx ingress on `:80` / `:8080`) | Unified Incident Timeline, Risk Badges, SLO Dashboards, Guided Rescue UI |
| **Core Backend** | Spring Boot `core-service` (`:8082`) — Auth/RBAC, Projects, CI/CD, Deployments, Incidents, K8s | Risk scoring, alert correlation rules, approval-gated remediation workflows |
| **Observability Backend** | Spring Boot `observability-service` (`:8083`) — Metrics, Loki queries, Webhooks, Notifications, AI bridge | Correlated timeline aggregator, anomaly ingestors, SLO/error-budget engine |
| **Log Streaming** | Spring Boot `log-watcher-service` (`:8084`) — Real-time K8s pod log SSE | Stream error triggers into notification + incident correlation |
| **AI Microservice** | Python FastAPI `ai-service` (`:8086`) — `OpsPilot-NeuralTransformer-v2` (`/diagnose`, `/analyze-pipeline`, `/analyze-error`, `/chat`, `/classify`) | Time-series anomaly/forecasting models, RAG/grounded ops assistant, cost/capacity heuristics |
| **Data & Telemetry** | PostgreSQL 15, Prometheus, Grafana Loki, Grafana (`monitoring` profile), Blackbox Exporter | Optional Redis / Apache Kafka / Elasticsearch where high-throughput event streaming is needed; AWS cost/usage API integration |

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
- [ ] **Step 3 — Deployment Intelligence & Pre-Deploy Risk Recommendations** *(Module 2)*
- [ ] **Step 4 — Anomaly Detection & Predictive Monitoring** *(Module 4)*
- [x] **Step 5 — Grounded AI Operations Assistant with RBAC** *(Module 5 — implemented)*
- [ ] **Step 6 — Intelligent Alert Correlation & Noise Reduction** *(Module 6)*
- [ ] **Step 7 — Guided Remediation & Runbook Assistant (Human-Approved Rescue)** *(Module 7)*
- [ ] **Step 8 — Infrastructure Capacity & Cost Optimization** *(Module 8)*
- [ ] **Step 9 — Service Health & SLO / Error-Budget Insights** *(Module 9)*

---

### Implementation checkpoint · 16 December 2026

Steps 2–9 now have application changes. An unchecked step still needs the work or validation listed below.

| Step | Available now | Remaining work |
|---|---|---|
| 2 | Open linked incidents in the inbox, page through project history, inspect automatic reports and request a fresh investigation. | Verified on disposable PostgreSQL and Prometheus with a scheduled memory alert. Older notices without incident IDs retain project navigation. |
| 3 | Live Operations and the project deployment dialog share an authorized risk endpoint. Deployments accept an optional validated service name, and project deployment risk filters release history by exact service without inferring legacy releases. Users can explicitly save pre-deploy risk checks (`POST /api/v1/projects/{projectId}/deployments/risk/checks`) that link once to the next matching completed manual deployment and surface scoped observed failure counts by saved risk level. | Calibrate weights against production outcomes once sufficient linked real outcomes accumulate. |
| 4 | Prometheus scans compare CPU, memory, network egress, HTTP 5xx rates and latency against distinct minute-aligned baseline observations. Active project anomaly incidents (`OPEN`, `INVESTIGATING`, `MITIGATED`) persist stable signal+condition state via Flyway [V30](backend/shared-lib/src/main/resources/db/migration/V30__incident_anomaly_signals.sql), append bounded evidence and emit one enriched Metrics notification when new signals or escalations appear while deduplicating repeats and suppressing downgrades across restarts. | Validate and calibrate thresholds with production traces. |
| 5 | Enforces project RBAC on `/query` and `/chat` before telemetry or AI calls; handles scoped queries across deployments, incidents, logs, pipeline failure evidence, and project-labelled Prometheus CPU/memory and `kube_pod_status_phase` pod phases (plus DB pod records, secret redaction, deterministic fallbacks, and clickable deep links). | Validate project labels and pod phase coverage in the target cluster. |
| 6 | The inbox groups messages by exact project and incident ID. Live Operations groups open alerts by project, resource, event type and 15-minute window, then sorts by severity and count. | Cross-tool inference, environment identifiers, configurable blast radius and persistent recurrence statistics. |
| 7 | Read-only runbook guidance and explicitly approved recovery checks with saved evidence and actor audit records. | Approval and execution for changes to Docker, Kubernetes and deployment pipelines remain unimplemented. |
| 8 | Seven-day CPU and memory medians and 95th percentiles with sizing guidance for selected monitoring sources. | AWS billing ingestion and cost estimates. |
| 9 | Persist HTTP non-5xx targets by project monitoring source and environment. Inspect one-hour, daily and weekly burn rates. Blackbox probe targets remain session-based. | Persistent latency and availability objectives and automatic attribution of breaches to recent changes. |

#### Using the new features

- In **Live Operations**, choose a project and select **Browse project history**. The server returns 50 rows at a time, ordered by timestamp, event type and record ID. Each page uses the initial upper time bound. The live snapshot remains separate.
- Open **Projects → Deployments** to check risk before recording a release, and optionally click **Save pre-deploy check** to snapshot the risk level for the current version, environment and optional service. The form records outcomes and does not run a deployment.
- In **Notification Center**, open **Metrics** or follow an incident link. Toggle **Grouped by incident** to see individual notices. In **Incident Management**, expand **Verify recovery** to compare the last two five-minute log windows. Each run requires explicit approval and logs the actor, counts and finding. Missing logs produce an inconclusive result.
- In Copilot, ask natural questions such as “How is CPU and memory for project #1?”, “Which pods are unhealthy in project #1?”, “Why did pipeline #7 fail?”, “Review incident #12”, or “Summarize project #3” for targets you can access. The server authorizes the target project first, retrieves strictly `project="<id>"` Prometheus CPU/memory and pod-phase evidence alongside project-only DB pod, pipeline, incident, deployment, and log records with secret redaction, falls back deterministically when `ai-service` is unavailable, and returns clickable deep links to the matching views.
- In **Live Operations → Capacity and reliability**, select a registered Docker monitoring source. Save a target between 0 and 100 percent, exclusive. The server matches the exact project, environment and source labels. Identically named sources in the same environment share metric series. The selected source ID owns its target.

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

On 16 December 2026 the production frontend build, 205 frontend tests and 515 tests across the shared library, core and observability services passed.

Run the [acceptance check](verification/scripts/phase2_investigations.py) from the repository root with Python 3, Java 17 and a local Docker daemon.

```sh
python3 verification/scripts/phase2_investigations.py
```

The check builds both services with the Maven wrapper and starts disposable PostgreSQL 15 and Prometheus instances on loopback ports. It applies V1–V27 to an empty database, registers two developers and loads [synthetic telemetry](verification/scripts/phase2-telemetry.sql). The scheduled memory rule and the anomaly detector produce separate incidents. The check verifies scoped evidence, denial of cross-user access, report history, notification links, timeline filters and deployment risk. It forces a failed inbox write and verifies rollback and automatic retry. It removes the containers and stops both services on exit.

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

## 6. Reference: Phase 2 Academic Scope Mapping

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
