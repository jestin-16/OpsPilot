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
- [ ] **Step 2 — Intelligent Incident Analysis & Unified Operational Insights** *(Modules 1 & 3 — Up Next)*
- [ ] **Step 3 — Deployment Intelligence & Pre-Deploy Risk Recommendations** *(Module 2)*
- [ ] **Step 4 — Anomaly Detection & Predictive Monitoring** *(Module 4)*
- [ ] **Step 5 — Grounded AI Operations Assistant with RBAC** *(Module 5)*
- [ ] **Step 6 — Intelligent Alert Correlation & Noise Reduction** *(Module 6)*
- [ ] **Step 7 — Guided Remediation & Runbook Assistant (Human-Approved Rescue)** *(Module 7)*
- [ ] **Step 8 — Infrastructure Capacity & Cost Optimization** *(Module 8)*
- [ ] **Step 9 — Service Health & SLO / Error-Budget Insights** *(Module 9)*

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
