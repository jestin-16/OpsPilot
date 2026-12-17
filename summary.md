# OpsPilot — Advanced Technical Architecture & System Blueprint

> **OpsPilot** is an enterprise-grade, AI-assisted **Internal Developer Platform (IDP)** and **Site Reliability Engineering (SRE)** workbench. It consolidates project governance, multi-cloud infrastructure integrations, automated deployment tracking, real-time Kubernetes/Docker log streaming via Server-Sent Events (SSE), synthetic blackbox probes, and AI-powered root-cause correlation into a single, high-performance web dashboard.

---

## 📑 Table of Contents

1. [Executive Summary & Problem Statement](#1-executive-summary--problem-statement)
2. [High-Level System Architecture](#2-high-level-system-architecture)
3. [Technology Stack & Frameworks](#3-technology-stack--frameworks)
4. [Backend Microservices Breakdown](#4-backend-microservices-breakdown)
   - [Core Domain, Auth & Phase 2 Intelligence (`core-service`)](#41-core-domain-auth--phase-2-intelligence-opspilot-core-service)
   - [Unified Observability, Notifications & AI Proxy (`observability-service`)](#42-unified-observability-notifications--ai-proxy-opspilot-observability-service)
   - [Sovereign AI Microservice (`ai-service`)](#43-sovereign-ai-microservice-ai-service)
   - [Kubernetes Log Streamer (`log-watcher-service`)](#44-kubernetes-log-streamer-opspilot-log-watcher-service)
   - [Shared Library (`shared-lib`)](#45-shared-library-comopspilotshared-lib)
5. [Frontend Single-Page Application (SPA)](#5-frontend-single-page-application-spa)
   - [Design Tokens & Locked Dark Theme](#51-design-tokens--locked-dark-theme)
   - [Project-First UX Navigation & Routing](#52-project-first-ux-navigation--routing)
   - [Real-Time Virtualized SSE Log Engine](#53-real-time-virtualized-sse-log-engine)
   - [Role-Based Access Control (RBAC) in UI](#54-role-based-access-control-rbac-in-ui)
6. [Multi-Provider Connector Ecosystem](#6-multi-provider-connector-ecosystem)
7. [Database Schema & Flyway Migration Journey (V1–V34)](#7-database-schema--flyway-migration-journey-v1v34)
8. [Telemetry, Monitoring & Logging Infrastructure](#8-telemetry-monitoring--logging-infrastructure)
9. [Security, Cryptography & Compliance](#9-security-cryptography--compliance)
10. [AI-Assisted Root Cause Diagnosis Engine](#10-ai-assisted-root-cause-diagnosis-engine)
11. [Developer SDK (`@opspilot/logger`)](#11-developer-sdk-opspilotlogger)
12. [Quality Assurance, Automated Testing & Verification](#12-quality-assurance-automated-testing--verification)
13. [Phase 2 AIOps Capabilities & Roadmap Reference](#13-phase-2-aiops-capabilities--roadmap-reference)
14. [Production Deployment, Ingress & Operations Runbook](#14-production-deployment-ingress--operations-runbook)

---

## 1. Executive Summary & Problem Statement

### 1.1 The Operational Challenge
In modern cloud-native software engineering, teams encounter persistent **tooling fragmentation** and **cognitive overload**:
- **Scattered Operations**: Developers oscillate between GitHub/GitLab, Jenkins, Kubernetes CLI (`kubectl`), Docker engines, AWS/Vercel consoles, Prometheus, Grafana, and Loki.
- **Insecure Observability Defaults**: Many container monitoring tools mount `/var/run/docker.sock` directly into containers, granting root-equivalent host access and creating dangerous privilege escalation vectors.
- **Context-Switching During Incidents**: When a production deployment fails, operators manually cross-reference git commit hashes, deployment timestamps, multi-container logs, and Prometheus spike graphs to deduce the failure cause.
- **Opaque Access Control**: Granting developers direct cloud console or `kubectl` credentials risks credential leakage or accidental destructive operations.

### 1.2 The OpsPilot Solution
OpsPilot solves these hurdles by providing a secure, centralized control plane:
1. **Single Pane of Glass**: Governs projects, deployments, infrastructure connectors, live log streams, synthetic health probes, and Phase 2 AIOps workflows in one unified React 19 interface.
2. **Zero-Socket Architecture**: Eliminates raw Docker socket mounts in favor of secure, token-authenticated push telemetry and remote API connectors.
3. **Project-First Organization**: Every log line, metric, deployment, incident, and integration is scoped directly to a specific project and environment (`dev`, `staging`, `prod`).
4. **Real-Time Streaming Engine**: Implements reactive Server-Sent Events (SSE) log pipelines backed by bounded circular ring buffers with regex-based credential masking.
5. **AI Root-Cause Diagnosis**: Heuristically correlates deployment boundaries with log error distributions and infrastructure events to explain failures and prescribe actionable remediation steps.

---

## 2. High-Level System Architecture

OpsPilot utilizes a containerized microservices architecture orchestrated via Docker Compose (`docker-compose.yml`), edge-proxied by Nginx (`frontend` container), and optionally published via a Cloudflare Zero Trust Tunnel.

```mermaid
graph TD
    User([Browser Client / Developer])
    SDK([Application SDK / @opspilot/logger])
    Cloudflare([Cloudflare Zero Trust Edge])
    Nginx[Nginx Alpine Reverse Proxy :80 / :8080]

    subgraph "Microservices Layer (Spring Boot 3.2.5 + Python FastAPI)"
        Core["core-service :8082<br/>Auth/RBAC, Projects, Integrations, Deployments, CI/CD, Incidents, Risk, Remediation, Cost, SLOs"]
        Obs["observability-service :8083<br/>Unified Logs, SSE Hub, Webhooks, Notifications, AI Proxy & Copilot"]
        Watcher["log-watcher-service :8084 (Host :8085)<br/>K8s Pod Watcher, SSE Streamer, Ring Buffer"]
        AiSvc["ai-service :8086<br/>OpsPilot-NeuralTransformer-v2 (ONNX INT8) + AIOpsSeq2SeqTransformer"]
    end

    subgraph "Data & Persistence Tier"
        Postgres[("PostgreSQL 15 Alpine :5432<br/>3NF Schema / Flyway Migrations V1-V34")]
        Prometheus[("Prometheus v3.14.0 :9090<br/>Remote Write / Scraper")]
        Loki[("Grafana Loki v3.0.0 :3100<br/>Internal Structured Log Store")]
        Grafana[("Grafana v13.2.0 :3000<br/>Telemetry Dashboards (monitoring profile)")]
        Blackbox[("Prometheus Blackbox :9115<br/>Synthetic Probing")]
    end

    User -->|HTTPS| Cloudflare
    Cloudflare -->|Cloudflare Tunnel| Nginx
    SDK -->|Push NDJSON/JSON Ingest| Nginx
    Nginx -->|Serve Dist SPA| User
    Nginx -->|/api/v1/auth, /projects, /deployments, /incidents, /alerts| Core
    Nginx -->|/api/v1/logs, /ingest, /notifications, /blackbox, /ai| Obs
    Nginx -->|/api/v1/k8s/stream| Watcher

    Core --> Postgres
    Core --> Prometheus
    Obs --> Postgres
    Obs --> Prometheus
    Obs --> Loki
    Obs -->|Internal HTTP :8086| AiSvc
    Core -->|Internal HTTP :8086| AiSvc

    Prometheus --> Blackbox
    Grafana --> Prometheus
    Grafana --> Postgres
```

---

## 3. Technology Stack & Frameworks

| Domain | Technology / Library | Version | Description & Role |
|---|---|---|---|
| **Backend Framework** | [Spring Boot](backend/pom.xml) | `3.2.5` | Modular Java microservice framework with Jakarta EE |
| **Java Runtime** | OpenJDK | `17` | LTS Java runtime environment (`java.version=17`) |
| **Security & Auth** | Spring Security 6 + JJWT | `0.12.5` | Stateless JWT tokens, BCrypt password hashing, Google OAuth verification |
| **Database & ORM** | PostgreSQL + Spring Data JPA / Hibernate | `15` | Relational 3NF data store, strict validation |
| **Database Migrations**| Flyway Core | `10.x` | Version-controlled schema migrations (`V1` through `V34`) |
| **Reactive Streams** | Project Reactor (`Flux`, `Mono`) | `3.6.x` | Asynchronous backpressure-managed log event streams |
| **Kubernetes Client**| Official Kubernetes Java Client | `19.0.0` | In-cluster & loopback pod watches, log streaming, remediation actions |
| **AI Microservice** | Python FastAPI + PyTorch + ONNX Runtime | `Python 3.12` | `OpsPilot-NeuralTransformer-v2` (ONNX INT8, 15 classes) + Seq2Seq remediation |
| **Frontend Framework**| [React](frontend/package.json) | `19.2.7` | Declarative component UI library |
| **Language & Build** | TypeScript + Vite | `~6.0.2` / `8.1.1+` | Strictly typed frontend with sub-second HMR and production bundling |
| **UI Styling** | Tailwind CSS + Lucide React | `4.3.3` / `1.25.0` | Theme-token-driven UI (`frontend/src/styles/`) and icon set |
| **State & Data Fetch**| TanStack React Query + React Virtual | `5.101.4` / `3.14.19` | Async query caching and 5,000-line virtualized log rendering |
| **Third-Party SSO** | `@react-oauth/google` | `0.13.5` | Google OAuth 2.0 authentication |
| **Telemetry & Metrics**| Prometheus, Loki, Grafana, Blackbox | `v3.14` / `v3.0` / `v13.2` / `v0.28` | Metrics collection, log aggregation, visualization, synthetic probing |
| **Reverse Proxy** | Nginx Alpine (`frontend/nginx.conf`) | `1.25+` | HTTP reverse proxy, static asset delivery, SSE chunk forwarding |
| **Tunneling** | Cloudflare Zero Trust Tunnel | `latest` | Secure ingress to `https://opspilot.jestin16.dev` without open inbound ports |

---

## 4. Backend Microservices Breakdown

### 4.1 Core Domain, Auth & Phase 2 Intelligence (`opspilot-core-service`)
- **Port**: `8082`
- **Controllers**:
  - [`AuthController`](backend/core-service/src/main/java/com/opspilot/controller/AuthController.java): Registration, BCrypt login, Google OAuth SSO, and JWT issuance.
  - [`ProjectController`](backend/core-service/src/main/java/com/opspilot/controller/ProjectController.java) & [`IntegrationController`](backend/core-service/src/main/java/com/opspilot/controller/IntegrationController.java): Project CRUD, connector management, test connections, and resource discovery.
  - [`DeploymentController`](backend/core-service/src/main/java/com/opspilot/controller/DeploymentController.java), [`GlobalDeploymentController`](backend/core-service/src/main/java/com/opspilot/controller/GlobalDeploymentController.java) & [`CiCdController`](backend/core-service/src/main/java/com/opspilot/controller/CiCdController.java): Real deployment tracking, deployment risk checks (`DeploymentRiskService`), and CI/CD pipelines.
  - [`IncidentController`](backend/core-service/src/main/java/com/opspilot/controller/IncidentController.java), [`ProjectTimelineController`](backend/core-service/src/main/java/com/opspilot/controller/ProjectTimelineController.java) & [`AnomalyMonitoringController`](backend/core-service/src/main/java/com/opspilot/controller/AnomalyMonitoringController.java): Incident management, automated investigations (`InvestigationService`), recovery verification, predictive `3σ` anomaly signals (`MetricDetector`/`AnomalyRecorder`), and guided remediation (`RemediationService`).
  - [`AlertCorrelationController`](backend/core-service/src/main/java/com/opspilot/controller/AlertCorrelationController.java), [`CapacityCostController`](backend/core-service/src/main/java/com/opspilot/controller/CapacityCostController.java), [`SloController`](backend/core-service/src/main/java/com/opspilot/controller/SloController.java) & [`ReliabilityController`](backend/core-service/src/main/java/com/opspilot/controller/ReliabilityController.java): Cross-tool alert correlation & blast-radius scoring (`IncidentCorrelationService`), AWS Cost Explorer SigV4 sync (`AwsCostService`), and persistent SLO breach attribution (`SloService`).
  - [`UserController`](backend/core-service/src/main/java/com/opspilot/controller/UserController.java) & [`AdminGovernanceController`](backend/core-service/src/main/java/com/opspilot/controller/AdminGovernanceController.java): System auditing, user management, and platform governance.

### 4.2 Unified Observability, Notifications & AI Proxy (`opspilot-observability-service`)
- **Port**: `8083`
- **Controllers & Services**:
  - [`ProjectLogController`](backend/observability-service/src/main/java/com/opspilot/projectlogs/ProjectLogController.java) & [`LogIngestService`](backend/observability-service/src/main/java/com/opspilot/projectlogs/LogIngestService.java): Filtered historical log queries, SSE streaming (`/api/v1/projects/{id}/logs/stream`), secret masking, and batch neural classification.
  - [`ConnectorRunner`](backend/observability-service/src/main/java/com/opspilot/projectlogs/ConnectorRunner.java): Scheduled background engine pulling logs from `CONNECTED` integrations.
  - [`ProjectIngestController`](backend/observability-service/src/main/java/com/opspilot/projectlogs/ProjectIngestController.java) & [`WebhookController`](backend/observability-service/src/main/java/com/opspilot/controller/WebhookController.java): Token-authenticated push ingestion and signed GitHub/GitLab webhook receivers.
  - [`NotificationController`](backend/observability-service/src/main/java/com/opspilot/controller/NotificationController.java) & [`AiAssistantController`](backend/observability-service/src/main/java/com/opspilot/controller/AiAssistantController.java): Unified Notification Center inbox, AI error/pipeline rescue enrichment, and RBAC-scoped Copilot (`AiAssistantService`, `CopilotEvidenceSupport`).
  - [`BlackboxService`](backend/observability-service/src/main/java/com/opspilot/service/BlackboxService.java): Synthetic HTTP/TLS probing querying Prometheus Blackbox Exporter.

### 4.3 Sovereign AI Microservice (`ai-service`)
- **Port**: `8086`
- **Files**: [`service.py`](ai-service/service.py), [`engine.py`](ai-service/engine.py), [`model_def.py`](ai-service/model_def.py), [`retrain_job.py`](ai-service/retrain_job.py)
- **Capabilities**:
  - Runs `OpsPilot-NeuralTransformer-v2` (ONNX INT8, 15 classes, `1.32 ms` mean latency) and `AIOpsSeq2SeqTransformer` completely on-premise.
  - Exposes `/api/v1/ai/health`, `/model-info`, `/metrics`, `/drift-check`, `/diagnose`, `/analyze-pipeline`, `/analyze-error`, `/chat`, `/classify`, and `/classify/batch`.

### 4.4 Kubernetes Log Streamer (`opspilot-log-watcher-service`)
- **Port**: `8084` (Host mapped to `8085` in `docker-compose.yml`)
- **Class**: [`KubernetesPodWatcher`](backend/log-watcher-service/src/main/java/com/opspilot/logwatcher/service/KubernetesPodWatcher.java)
- **Capabilities**:
  - Maintains persistent watches via Kubernetes OpenAPI client (`Watch<V1Pod>`), emits pod logs via [`LogRingBuffer`](backend/log-watcher-service/src/main/java/com/opspilot/logwatcher/service/LogRingBuffer.java), detects crash loops, and masks secrets via [`CredentialMasker`](backend/shared-lib/src/main/java/com/opspilot/security/credential/CredentialMasker.java).

### 4.5 Shared Library (`com.opspilot:shared-lib`)
- Reusable cross-cutting dependency imported across microservices:
  - **Entity Domain Models**: `Project`, `Deployment`, `Integration`, `LogEntity`, `Incident`, `Alert`, `AlertRule`, `NotificationEntity`, `PipelineRunEntity`, `User`, `Role`, `InfrastructureEvent`.
  - **Security & Encryption**: [`JwtAuthenticationFilter`](backend/shared-lib/src/main/java/com/opspilot/config/JwtAuthenticationFilter.java), [`IngestTokenFilter`](backend/shared-lib/src/main/java/com/opspilot/config/IngestTokenFilter.java), [`RateLimitingFilter`](backend/shared-lib/src/main/java/com/opspilot/config/RateLimitingFilter.java), [`SecretEncryptionConverter`](backend/shared-lib/src/main/java/com/opspilot/converter/SecretEncryptionConverter.java) (`enc:v1:` AES-256-GCM).
  - **Connector & AI Bridges**: [`IntegrationConnector`](backend/shared-lib/src/main/java/com/opspilot/connector/IntegrationConnector.java), [`ErrorNotificationAiService`](backend/shared-lib/src/main/java/com/opspilot/service/ErrorNotificationAiService.java), [`PipelineAiAnalysisService`](backend/shared-lib/src/main/java/com/opspilot/service/PipelineAiAnalysisService.java), [`AlertEvaluator`](backend/shared-lib/src/main/java/com/opspilot/alerting/AlertEvaluator.java).

---

## 5. Frontend Single-Page Application (SPA)

The frontend is built with React 19, Vite 8, TypeScript, and Tailwind CSS v4. It is structured around the **Project-First** philosophy.

```
frontend/src/
├── components/          # Reusable UI cards, tables, modals, badges, layout
│   ├── AlertProvider.tsx
│   ├── ConfirmProvider.tsx
│   ├── Layout.tsx       # Main app layout with Topbar, Sidebar, ProjectSwitcher
│   └── ProjectSwitcher.tsx
├── context/             # Global React Contexts
│   ├── AuthContext.tsx & AuthProvider.tsx
│   └── ProjectContext.tsx & ProjectProvider.tsx
├── hooks/               # Custom React hooks (useLogStream, useMetrics, etc.)
├── lib/                 # Core utilities & testable helpers
│   ├── api.ts           # Axios client with JWT interceptor & refresh loop
│   ├── deployments.ts   # Deployment status calculation and duration formatters
│   ├── integrationTypes.ts # Form definitions for multi-provider configurations
│   ├── logBuffer.ts     # Bounded in-memory virtual log buffer (5,000 items)
│   └── sse.ts           # Streaming fetch reader & Last-Event-ID resume parser
├── pages/               # 30+ Route components (Dashboard, Logs, Integrations, etc.)
└── utils/               # Roles (`canAccessRole`, `isAdmin`) and date helpers
```

### 5.1 Design Tokens & Locked Dark Theme
OpsPilot enforces a high-contrast dark theme optimized for SRE and DevOps workflows:

| Token Name | Hex Code | Visual Application |
|---|---|---|
| **Main Background** | `#060B18` | Deep space base background |
| **Card Background** | `#0F1B2E` | Elevated component cards, panels, and modals |
| **Panel Secondary** | `#13233B` | Input fields, active dropdowns, table headers |
| **Borders** | `#1E2D45` | Subtle dividers and structural borders |
| **Primary Accent** | `#38BDF8` | Cyan accent for buttons, active links, primary metrics |
| **AI Accent** | `#A78BFA` | Violet accent for AI Assistant cards, badges, and triggers |
| **Warning Accent** | `#F59E0B` | Amber alert badges, incident flags |
| **Success Accent** | `#10B981` | Emerald badges for active integrations, healthy pods |
| **Danger Accent** | `#EF4444` | Red badges for failed builds, crashing pods |
| **Primary Text** | `#F8FAFC` | High-contrast headings and active data values |
| **Muted Text** | `#94A3B8` | Subtitles, metadata, and placeholder text |

### 5.2 Project-First UX Navigation & Routing
- In the top-left sidebar, the [`ProjectSwitcher`](frontend/src/components/ProjectSwitcher.tsx) allows users to select an active project.
- Once selected, navigation links (`/logs`, `/deployments`, `/integrations`, `/monitoring`, `/incidents`) automatically scope their views to the active project context.
- If no project is selected, the system gracefully displays cross-project aggregate dashboards with a prominent option to view all resources.

### 5.3 Real-Time Virtualized SSE Log Engine
Live logs are displayed with zero latency using a custom streaming engine implemented in [`frontend/src/lib/sse.ts`](frontend/src/lib/sse.ts) and [`frontend/src/lib/logBuffer.ts`](frontend/src/lib/logBuffer.ts):
- **Fetch ReadableStream**: Instead of the browser's native `EventSource` (which cannot attach HTTP `Authorization: Bearer` headers), OpsPilot uses `window.fetch()` with a `ReadableStreamDefaultReader` and `TextDecoder`.
- **Automatic Reconnection & Resumption**: Parses incoming server `id:` lines. Upon network disconnection, reconnects with exponential backoff and passes `Last-Event-ID` to replay any missed log records.
- **Bounded Buffer & Virtualization**: The frontend buffer is capped at 5,000 lines to prevent DOM node bloat and browser memory leaks. A virtualized scroll container renders only visible lines.
- **Interactive Controls**: Auto-scroll toggling, pause/resume, level filters (`DEBUG`, `INFO`, `WARN`, `ERROR`), and regex text searching.

### 5.4 Role-Based Access Control (RBAC) in UI
Route protection is enforced using custom wrappers:
- `ProtectedRoute`: Ensures the user holds an active JWT session.
- `RoleRoute`: Validates user role against allowed role arrays (e.g. `['DEVELOPER', 'DEVOPS']`).
- `AdminRoute`: Restricts system governance (`/admin`, `/users`, `/admin/projects`) strictly to `ADMIN` users.

---

## 6. Multi-Provider Connector Ecosystem

OpsPilot provides a unified connector abstraction ([`IntegrationConnector`](backend/shared-lib/src/main/java/com/opspilot/connector/IntegrationConnector.java)) in `shared-lib`. Each integration supports connection testing, dynamic resource discovery, and historical/live log streaming:

```mermaid
classDiagram
    class IntegrationConnector {
        <<interface>>
        +ProviderType getProviderType()
        +ConnectionResult testConnection(ConnectorConfig, ConnectorSecrets)
        +List~Resource~ discoverResources(ConnectorConfig, ConnectorSecrets)
        +Flux~LogEntry~ streamLogs(ConnectorConfig, ConnectorSecrets, LogFilters)
        +List~LogEntry~ fetchHistory(ConnectorConfig, ConnectorSecrets, LogFilters)
    }

    class DockerConnector {
        +testConnection()
        +streamLogs()
        +fetchHistory()
    }

    class KubernetesConnector {
        +testConnection()
        +streamLogs()
        +fetchHistory()
    }

    class GitConnector {
        +testConnection()
        +fetchHistory()
    }

    class CicdConnector {
        +testConnection()
        +fetchHistory()
    }

    class AppLogsConnector {
        +testConnection()
        +streamLogs()
    }

    IntegrationConnector <|.. DockerConnector
    IntegrationConnector <|.. KubernetesConnector
    IntegrationConnector <|.. GitConnector
    IntegrationConnector <|.. CicdConnector
    IntegrationConnector <|.. AppLogsConnector
```

### Connector Matrix

| Provider | Ingest / Read Mechanism | Configuration Parameters | Secrets Handled (Vault Encrypted) | Capabilities |
|---|---|---|---|---|
| **Docker** | Docker Engine HTTP API over TCP | `host`, `containers` | `caCert` | Container discovery, live logs, status monitoring |
| **Kubernetes** | Kubernetes API / In-cluster SA | `apiServer`, `namespace`, `podName`, `labelSelector` | `token`, `caCert` | Pod discovery, CrashLoopBackOff detection, SSE log tailing |
| **Git (`GITHUB`)** | GitHub REST API + Webhooks | `repo`, `apiBaseUrl`, `pollSeconds` | `token`, `webhookSecret` | Commits, PRs, workflow runs, deployment webhooks |
| **CI/CD** | GitHub Actions / Jenkins API | `baseUrl`, `job`, `repo` | `token`, `username`, `apiToken` | Run history, step logs, build state tracking |
| **App Logs** | Push REST Ingest / Webhook | `app` | Push Ingest Token (`opl_...`) | Multi-format log ingestion (JSON, NDJSON, Text) |
| **AWS** | AWS SDK v2 | `region` | `accessKey`, `secretKey` | EC2, ECS, EKS discovery, CloudWatch logs & metrics |
| **Vercel** | Vercel REST API | `teamId` (optional) | `token` | Project discovery, deployment build logs, events |
| **Oracle Cloud** | OCI Java SDK | `tenancyOcid`, `region`, `compartmentId` | `privateKey`, `fingerprint` | Compute instances, OCI Logging |

---

## 7. Database Schema & Flyway Migration Journey (V1–V34)

OpsPilot enforces strict Third Normal Form (3NF) relational integrity in PostgreSQL. All schema changes are tracked and executed via Flyway migrations located in [`backend/shared-lib/src/main/resources/db/migration`](backend/shared-lib/src/main/resources/db/migration):

```mermaid
stateDiagram-v2
    [*] --> V1_Initial_Schema
    V1_Initial_Schema --> V2_Add_Indexes
    V2_Add_Indexes --> V3_Log_Sources
    V3_Log_Sources --> V4_Platform_Governance
    V4_Platform_Governance --> V5_Project_Ownership_Logs
    V5_Project_Ownership_Logs --> V6_Email_Verification
    V6_Email_Verification --> V7_Incidents
    V7_Incidents --> V8_Integrations
    V8_Integrations --> V9_Infrastructure_Events
    V9_Infrastructure_Events --> V10_Alert_Engine
    V10_Alert_Engine --> V11_Update_Incidents_Alerts
    V11_Update_Incidents_Alerts --> V12_Notification_Engine
    V12_Notification_Engine --> V13_Pipeline_Sources
    V13_Pipeline_Sources --> V14_Docker_Log_Sources
    V14_Docker_Log_Sources --> V15_Project_First_Slug_Default
    V15_Project_First_Slug_Default --> V16_Integrations_Connectors
    V16_Integrations_Connectors --> V17_Unified_Logs
    V17_Unified_Logs --> V18_Align_Schema_Entities
    V18_Align_Schema_Entities --> V19_Real_Deployments
    V19_Real_Deployments --> V20_Drop_Stale_Enum_Checks
    V20_Drop_Stale_Enum_Checks --> [*]
```

### Migration History Breakdown

1. **`V1__init_schema.sql`**: Initial 3NF tables: `users`, `roles`, `user_roles`, `projects`, `deployments`, `containers`, `pods`, `logs`, `notifications`, `pipeline_runs`, `audit_logs`.
2. **`V2__add_indexes.sql`**: High-performance composite indexes on `logs(source_service, timestamp)`, `deployments(project_id, deployed_at)`.
3. **`V3__add_log_sources.sql`**: Push monitoring log sources with API token hashing.
4. **`V4__platform_governance.sql`**: Platform governance tables: `platform_settings` and `platform_integrations`.
5. **`V5__add_project_ownership_to_logs.sql`**: Direct foreign key relation between `logs` and `projects`.
6. **`V6__email_verification.sql`**: Table `email_verification_otps` with TTL, attempts count, and resend timestamps.
7. **`V7__add_incidents.sql`**: Incident management table (`incidents`) tracking severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`) and resolution workflows.
8. **`V8__add_integrations.sql`**: Multi-cloud provider integration definitions (`integrations`, `resources`).
9. **`V9__add_infrastructure_events.sql`**: Infrastructure event logging (`infrastructure_events`).
10. **`V10__add_alert_engine.sql`**: Alert rules (`alert_rules`) and active alerts (`alerts`).
11. **`V11__update_incidents_for_alerts.sql`**: Correlates alerts directly to triggered incident tickets.
12. **`V12__add_notification_engine.sql`**: Notification policies and multi-channel delivery audit (`notification_deliveries`).
13. **`V13__add_pipeline_sources.sql`**: Webhook receivers and secrets for external CI pipelines (`pipeline_sources`).
14. **`V14__docker_log_sources.sql`**: Specialized Docker push configuration parameters.
15. **`V15__project_first_slug_environment_default.sql`**: Introduces URL-safe project `slug` and `environment` (`dev`, `staging`, `prod`). Automatically migrates legacy orphan records into a created **Default Project**.
16. **`V16__integrations_connectors.sql`**: Connector credential references, ingest token prefix, and unique SHA-256 ingest token index (`uq_integrations_ingest_token_hash`).
17. **`V17__unified_logs.sql`**: Unifies multi-provider logs with `integration_id`, `source_type`, and flexible JSON `metadata`. Creates composite indexes: `idx_logs_project_integration_ts` and `idx_logs_project_level_ts`.
18. **`V18__align_schema_with_entities.sql`**: Enforces strict synchronization between Hibernate JPA entities and Postgres columns; baselines legacy installations.
19. **`V19__real_deployments.sql`**: Shifts from simulated deployments to real deployment tracking (`source` MANUAL or GITHUB, `external_id`, `url`, `actor`). Labels legacy simulated records as `SIMULATED`.
20. **`V20__drop_stale_enum_checks.sql`**: Drops rigid Hibernate-generated enum CHECK constraints on `integrations`, `resources`, and `infrastructure_events` to enable flexible provider categories.
21. **`V21__delete_simulated_and_mock_data.sql` – `V22__remove_registration_email_verification.sql`**: Purges legacy mock records and streamlines registration flow.
22. **`V23__github_ai_pipeline_intelligence.sql`**: Adds `pull_request_logs`, pipeline AI diagnosis columns, and enriched notification fields (`source_type`, `title`, `project_id`, `ai_explanation`, `ai_remediation`).
23. **`V24__incident_investigations.sql` – `V27__alert_correlation.sql`**: Adds append-only `incident_investigations`, notification-to-incident linking, `docker_log_sources` reliability targets, and transactional alert correlation queuing (`correlation_pending`).
24. **`V28__deployment_service.sql` – `V30__incident_anomaly_signals.sql`**: Adds deployment `service` scoping, `deployment_risk_checks` calibration snapshots, and `incident_anomaly_signals` state persistence.
25. **`V31__alert_correlation_intelligence.sql` – `V34__slo_objectives_and_breaches.sql`**: Adds `alert_correlation_configs`, `alert_recurrence_stats`, `remediation_executions`, `aws_cost_snapshots`, `slo_objectives`, and `slo_breach_attributions`.

---

## 8. Telemetry, Monitoring & Logging Infrastructure

OpsPilot features a zero-trust, push-and-pull telemetry architecture:

```
[Target Hosts / Services / Containers]
           │
           ├── Push Logs (JSON/NDJSON) ──► POST /api/v1/ingest/{projectId} (OpsPilot Ingest API)
           ├── Push Deployments ─────────► POST /api/v1/ingest/{projectId}/deployments
           └── Synthetic HTTP Probes ────► OpsPilot Blackbox Exporter (:9115)
                                                      │
                                                      ▼
                                       ┌─────────────────────────────┐
                                       │ opspilot-observability-svc  │
                                       └──────────────┬──────────────┘
                                                      │
                       ┌──────────────────────────────┼──────────────────────────────┐
                       ▼                              ▼                              ▼
             ┌──────────────────┐           ┌──────────────────┐           ┌──────────────────┐
             │ PostgreSQL 15    │           │ Prometheus v3.14 │           │ Loki v3.0        │
             │ Historical Logs  │           │ Actuator/Host    │           │ Push Log Store   │
             │ & Incidents      │           │ System Metrics   │           │ (Internal Only)  │
             └─────────┬────────┘           └─────────┬────────┘           └──────────────────┘
                       │                              │
                       └──────────────┬───────────────┘
                                      ▼
                            ┌───────────────────┐
                            │ Grafana v13.2     │
                            │ Pre-provisioned   │
                            │ Dashboards (:3000)│
                            └───────────────────┘
```

- **Prometheus v3.14.0**: Scrapes Spring Boot Actuator `/actuator/prometheus` endpoints and receives remote write metrics.
- **Grafana v13.2.0**: Auto-provisioned with Postgres and Prometheus datasources. Pre-configured dashboards display JVM memory, GC pauses, gateway request latencies, and container metrics.
- **Grafana Loki v3.0.0**: Used as an internal, secure log store. Port 3100 is intentionally kept internal; all external agents push logs through the token-authenticated OpsPilot Ingest API.
- **Prometheus Blackbox Exporter v0.28.0**: Synthetic probing tool that verifies HTTP endpoints, TLS certificates, and TCP latency against public or internal endpoints.

---

## 9. Security, Cryptography & Compliance

OpsPilot is engineered around defensive, zero-trust security principles:

### 9.1 Zero-Socket Container Security
Early monitoring prototypes relied on mounting `/var/run/docker.sock` into containers. OpsPilot eliminates this attack surface entirely:
- No service mounts Docker daemon sockets.
- Docker telemetry is retrieved either via TLS-secured Docker TCP endpoints with CA certificate validation or pushed directly by applications using the OpsPilot SDK.

### 9.2 Credentials Vault & At-Rest Encryption
Integration secrets (GitHub personal access tokens, AWS secret keys, Kubernetes bearer tokens, Vercel tokens) are encrypted before writing to PostgreSQL:
- **Algorithm**: AES-256-GCM authenticated encryption with a 12-byte random Initialization Vector (IV) and a 128-bit authentication tag.
- **Storage Format**: `enc:v1:` + Base64(IV + Ciphertext).
- **Key Enforcement**: Derived via SHA-256 from the mandatory `OPSPILOT_ENCRYPTION_KEY` environment variable. Microservices refuse to boot if this key is missing.
- **Zero-Secret API Responses**: DTOs (`IntegrationResponse`) strip all secret fields. Plaintext secrets are never returned in any REST endpoint.

### 9.3 Ingest Token Security
Applications pushing logs use per-integration ingest tokens:
- **Format**: `opl_` prefix followed by 32 cryptographically secure random bytes (Base64 URL-safe).
- **Storage**: Raw tokens are **never** stored in the database. Only their SHA-256 hex digest is persisted.
- **Verification**: Incoming tokens are hashed and compared against stored hashes using `MessageDigest.isEqual` (constant-time comparison to prevent timing attacks).
- **Display**: The UI only exposes a safe display prefix (e.g. `opl_AbCd1234...`).

### 9.4 Credential Masking in Telemetry
All streamed and persisted logs pass through [`CredentialMasker.java`](backend/shared-lib/src/main/java/com/opspilot/security/credential/CredentialMasker.java), which applies regular expressions matching passwords, bearer tokens, AWS keys, and authorization headers, replacing them with `********`.

---

## 10. AI-Assisted Root Cause Diagnosis Engine

The AI assistant ([`AiAssistantService`](backend/observability-service/src/main/java/com/opspilot/service/AiAssistantService.java)) provides automated incident diagnosis:

```mermaid
flowchart TD
    Trigger([User triggers AI Diagnosis / Webhook Incident]) --> FetchDeployment[Identify Target Deployment ID]
    FetchDeployment --> ResolveWindow[Calculate Time Window: DeployedAt ± 10 Minutes]
    ResolveWindow --> QueryLogs[(Query Project Logs within Window)]
    QueryLogs --> FilterErrors{Errors or Warnings Found?}
    FilterErrors -->|Yes| CorrelateCause[Correlate Primary Error & Offending Microservice]
    FilterErrors -->|No| NormalOperation[Confirm Healthy Deployment Status]
    CorrelateCause --> GenerateRemediation[Generate Root Cause & 3-Step Remediation Plan]
    NormalOperation --> ReturnHealthy[Return Normal Status Report]
    GenerateRemediation --> ReturnDiagnosis[Deliver AI Diagnosis DTO to Client]
    ReturnHealthy --> ReturnDiagnosis
```

### How It Works:
1. **Deployment Context Resolution**: Given a deployment ID (or auto-resolving the latest visible deployment for the project), it queries the exact deployment timestamp.
2. **Time-Bounded Log Window**: Restricts log correlation to $\pm 10$ minutes around the deployment event.
3. **Database-Level Filtering**: Queries the project's error and warning logs directly in PostgreSQL, capped at 50 critical entries to ensure predictable latency.
4. **Diagnosis Generation**:
   - Synthesizes the primary root-cause error, identifying the culpable service or integration.
   - Formulates actionable, prescriptive remediation steps (e.g., container memory limit increases, rollback recommendations, environment variable reviews).

---

## 11. Developer SDK (`@opspilot/logger`)

Located in [`sdks/opspilot-node`](sdks/opspilot-node), the official Node.js SDK allows any service to push logs into OpsPilot with zero configuration:

```javascript
const { initOpsPilot, flushLogs } = require('opspilot-logger');

// Initialize SDK early in application startup
initOpsPilot({
  webhookUrl: 'https://opspilot.jestin16.dev/api/v1/ingest/webhook/2',
  sourceService: 'orders-api',
  batchSize: 20,         // Default: 10
  flushIntervalMs: 3000  // Default: 5000 ms
});

// Standard console output is automatically captured, formatted, and shipped
console.log("Processing order #94821");
console.warn("Inventory low for item #120");
console.error("Payment gateway timed out!");

// In serverless environments (AWS Lambda, Vercel Functions):
await flushLogs();
```

---

## 12. Quality Assurance, Automated Testing & Verification

OpsPilot maintains an extensive, multi-tier testing strategy across unit, integration, and end-to-end browser environments.

### 12.1 Backend Unit & Integration Tests (JUnit 5)
Verified on 2026-12-17 via `cd backend && ./mvnw test` (**576 passing tests**, 0 failures, 0 skipped):
- `shared-lib`: **241 tests** (security, cryptography, connectors, alerting, `ErrorNotificationAiService`, `PipelineAiAnalysisService`).
- `core-service`: **179 tests** (`DeploymentRiskService`, `MetricDetector`, `AnomalyRecorder`, `IncidentCorrelationService`, `RemediationService`, `AwsCostService`, `SloService`, `Phase2ControllersTest`).
- `observability-service`: **136 tests** (`AiAssistantService`, `AiAssistantController`, `LogIngestService`, `NotificationService`, ingest/push security).
- `log-watcher-service`: **20 tests** (`LogRingBuffer`, `LogParser`, `ExponentialBackoff`, `HealthSummary`, integration).

### 12.2 Frontend Lint, Build & Unit Tests (Vitest)
Verified on 2026-12-17 via `oxlint`, `tsc -b && vite build` (2,677 modules), and `vitest run` (**33 test files, 228 passing tests**):
- Covers `NotificationCenter`, `IncidentManagement`, `GuidedRemediation`, `OperationalInsights`, `DeploymentRisk`, `AiCopilotDrawer`, `LiveOperations`, `BlackboxMonitoring`, `AdminDashboard`, `sse`, `logBuffer`, and validation helpers.

### 12.3 Sovereign AI & Phase 2 Live Acceptance Verification
- **`ai-service` pytest (`cd ai-service && .venv/bin/pytest -q`)**: **20 passing tests** covering `OpsPilot-NeuralTransformer-v2`, ONNX INT8 inference (`1.32 ms` mean latency), drift detection, and diagnostic/chat endpoints.
- **Phase 2 End-to-End Acceptance Suite (`python3 verification/scripts/phase2_investigations.py`)**: Verified against disposable PostgreSQL 15 (`V1`–`V34`), Prometheus v3.14.0, and live `ai-service` (scoped investigations, RBAC denial, transactional alert rollback/retry, anomaly forecast, risk calibration, correlation config, remediation approval, AWS billing import, SLO breach attribution, and Copilot grounding).
- **Selenium E2E Suite (`tests/`)**: Automated Chrome WebDriver + Pytest tests covering landing, authentication, dashboard, and monitoring flows.

---

## 13. Phase 2 AIOps Capabilities & Roadmap Reference

All nine Phase 2 AIOps modules (Notification Center AI Rescue, Incident Investigations & Operational Timeline, Deployment Risk Intelligence, Predictive Anomaly Monitoring, RBAC-Scoped Copilot, Intelligent Alert Correlation, Guided Runbook Remediation, AWS Cost & Capacity Optimization, and Persistent SLO Breach Attribution) are implemented and regression-tested. See [`phase.md`](phase.md) for the full architecture and the execution-ready **Section 6 Next Steps Working Plan** (Workstreams 1–5 covering cross-tool notification gap closure, V10 threshold calibration, live cluster/AWS validation, and Phase 3 RAG/retraining evolution).

---

## 14. Production Deployment, Ingress & Operations Runbook

### 14.1 Deployment Architecture
OpsPilot runs containerized via Docker Compose (`docker-compose.yml`), reverse-proxied by Nginx Alpine (`frontend/nginx.conf` on ports `80` and `8080`), and optionally published via a **Cloudflare Zero Trust Tunnel** to [`https://opspilot.jestin16.dev`](https://opspilot.jestin16.dev).

- **SSE Buffering Safeguards**: `proxy_buffering off; proxy_cache off;` in Nginx ensures real-time SSE log streaming delivery without intermediate socket buffering.

### 14.2 Operations Runbook (Linux)

```bash
# 1. Start full stack (Docker Compose + monitoring + tunnel + runner)
./start.sh

# Or rebuild images without tunnel/runner:
./start.sh --build --no-tunnel --no-runner

# 2. Check container status & logs
docker compose ps
docker compose logs -f

# 3. Stop the platform cleanly
./stop.sh
```

### 14.3 Key Verification Endpoints
- **Production URL**: `https://opspilot.jestin16.dev`
- **Local UI / Gateway**: `http://localhost:80` (alt `http://localhost:8080`)
- **AI Service Health**: `http://127.0.0.1:8086/api/v1/ai/health`
- **Grafana Monitoring**: `http://127.0.0.1:3000`
- **PostgreSQL CLI**: `docker exec -it opspilot-postgres psql -U opspilot -d opspilot`
