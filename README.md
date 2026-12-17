# OpsPilot — AI-Assisted Internal Developer Platform (IDP) & Observability Workbench

[![Production URL](https://img.shields.io/badge/Production%20Live-opspilot.jestin16.dev-0ea5e9?style=for-the-badge&logo=cloudflare&logoColor=white)](https://opspilot.jestin16.dev)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.2.5-6DB33F?style=for-the-badge&logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)
[![React](https://img.shields.io/badge/React-19.2-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-AIOps%20Engine-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-INT8%20Quantized-005CED?style=for-the-badge&logo=onnx&logoColor=white)](https://onnxruntime.ai/)
[![Vite](https://img.shields.io/badge/Vite-8.1-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-38BDF8?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%20Alpine-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prometheus](https://img.shields.io/badge/Prometheus-v3.14-E6522C?style=for-the-badge&logo=prometheus&logoColor=white)](https://prometheus.io/)
[![Loki](https://img.shields.io/badge/Grafana%20Loki-v3.0-F46800?style=for-the-badge&logo=grafana&logoColor=white)](https://grafana.com/oss/loki/)

**OpsPilot** is an enterprise-grade Internal Developer Platform (IDP) and intelligent AIOps telemetry workbench designed to unify project workspace isolation, continuous deployment tracking, Docker and Kubernetes cluster telemetry, structured high-throughput log ingestion (NDJSON/JSON), Prometheus metrics, real-time Server-Sent Events (SSE) streaming, sovereign on-premise AI diagnostics, and administrative governance into a single cohesive, high-performance web experience.

---

## 🏗️ System Architecture

OpsPilot is engineered as a containerized microservices ecosystem with high-throughput edge routing, encrypted secret vaults, sovereign AI inference, and real-time event streaming:

```mermaid
graph TD
    User([User / Browser])
    Cloudflare[Cloudflare Edge Tunnel - opspilot.jestin16.dev]
    
    subgraph Ingress & Presentation Layer
        Nginx[Nginx Alpine Edge Proxy - Port 80/8080]
        Frontend[React 19 + TypeScript + Tailwind v4 + Three.js]
        CopilotDrawer[Global AI Copilot Drawer - Custom Event Bus]
    end

    subgraph "Backend Microservices (Spring Boot 3 + Python FastAIOps)"
        CoreService[core-service :8082<br/>Auth, RBAC, Projects, CI/CD, Deployments, Incidents, Alerts]
        ObsService[observability-service :8083<br/>Log Store, SSE Streamer, Ingest Webhooks, Telemetry Router, AI Proxy]
        AiService[ai-service :8086<br/>Sovereign Neural Transformer, INT8 ONNX Engine, FastAIOps API]
        WatcherService[log-watcher-service :8084<br/>Fabric8 K8s Pod Watcher & SSE Buffer]
        SharedLib[shared-lib<br/>Flyway V1-V34, AES-256 Encryption, Connector Contracts]
    end

    subgraph "Telemetry, Observability & Persistence"
        PostgreSQL[(PostgreSQL 15 Store<br/>3NF Schema & Audit Trails)]
        Loki[(Grafana Loki v3.0<br/>High-Volume Log Store)]
        Prometheus[(Prometheus v3.14<br/>Metrics & Remote Write)]
        Grafana[Grafana Dashboards :3000]
        Blackbox[Blackbox Exporter :9115]
    end

    subgraph "External Integrations & Multi-Channel Dispatch"
        DockerDaemon[Docker Engine TCP]
        K8sCluster[Kubernetes Cluster API]
        GitHubCI[GitHub Actions / Webhooks]
        JenkinsCI[Jenkins CI Server]
        NotificationEngine[Slack, Discord, MS Teams, PagerDuty]
        NodeSDK[Node.js SDK @opspilot/logger]
    end

    User -->|HTTPS :443| Cloudflare
    Cloudflare -->|TLS Tunnel| Nginx
    Nginx -->|Static Assets| Frontend
    Frontend <-->|opspilot:open-copilot| CopilotDrawer
    Nginx -->|/api/v1/projects, /api/v1/auth, /api/v1/incidents| CoreService
    Nginx -->|/api/v1/logs, /api/v1/ingest, /api/v1/ai| ObsService
    Nginx -->|/api/v1/k8s/stream| WatcherService

    CoreService -.-> SharedLib
    ObsService -.-> SharedLib
    WatcherService -.-> SharedLib

    CoreService --> PostgreSQL
    CoreService -->|Alert Dispatch with AI Context| NotificationEngine
    ObsService --> PostgreSQL
    ObsService --> Loki
    ObsService --> Prometheus
    ObsService -->|Internal HTTP :8086| AiService
    WatcherService --> K8sCluster
    
    Prometheus --> CoreService
    Prometheus --> ObsService
    Grafana --> Prometheus
    Grafana --> PostgreSQL
    Blackbox --> Nginx

    DockerDaemon --> ObsService
    K8sCluster --> ObsService
    GitHubCI --> CoreService
    JenkinsCI --> CoreService
    NodeSDK -->|NDJSON/JSON Ingest| ObsService
```

---

## 🌟 Key Platform Features

### 1. Modern Visual Experience & Landing Showcase
- **Three.js 3D Signal Network**: Dynamic particle and node network visualizer simulating ingress and cluster packet telemetry.
- **Interactive Terminal ASCII Art**: Hand-crafted animated ASCII aesthetic celebrating hacker-first developer tooling.
- **Hero Orbit Animation**: Rotating real-time ecosystem status rings tracking Kubernetes, Docker, and CI/CD states.
- **Responsive Locked Dark Theme**: High-contrast, accessibility-first design system tuned for incident response and long DevOps shifts (`#060B18` canvas with Sky Cyan and Diagnostic Violet accents).

### 2. Multi-Tenant Project Workspace Scoping
- **Strict Tenant Isolation**: Workspaces, live logs, Docker log sources, and metrics are isolated by project ownership.
- **Session Hygiene**: Local storage and query cache partitioning by `user.id` ensures zero data bleed between users.
- **Role-Based Access Control (RBAC)**: Fine-grained permissions for `Admin`, `Developer`, and `DevOps` personas.
- **Admin Governance Portal**: Platform administrators review cross-workspace activity, inspect audit logs, configure quotas, and quarantine workloads.

### 3. Real-Time Telemetry & Log Streaming
- **Server-Sent Events (SSE)**: Resilient live log tailing using standard `fetch` streams with automatic reconnects and `Last-Event-ID` offset recovery.
- **Virtualized High-Volume Viewer**: Render up to 5,000 log lines in memory with zero UI lag powered by `@tanstack/react-virtual`.
- **Log Source Badges & Level Filtering**: Instant client-side and server-side filtering by service, log level (`DEBUG`, `INFO`, `WARN`, `ERROR`), and regex patterns.
- **One-Click Diagnostic Ingestion**: Contextual "Ask Copilot" button beside log lines automatically sends stack traces and error messages directly into the AI Copilot Drawer.

### 4. Comprehensive Multi-Cloud & DevOps Connectors (14 Supported)
OpsPilot provides first-class native connectors with unified credential vaulting, connectivity testing, resource discovery, and log streaming:
- **Container & Cluster Runtime**:
  - **Docker Engine API**: Direct TCP communication to discover containers, fetch historical logs, and inspect container health.
  - **Kubernetes Cluster Monitoring**: Pod lifecycle management, container log streaming via service-account bearer tokens or in-cluster credentials.
- **Source Control & CI/CD Pipelines**:
  - **GitHub Actions**: Webhooks, workflow runs, commit timeline, and token-based log retrieval.
  - **GitLab CI/CD**: Repository commits, pipeline webhooks (`X-Gitlab-Token`), and multi-branch tracking.
  - **Jenkins CI**: Build status, live console log extraction, and webhook triggers.
  - **Custom CI/CD**: Generic push-based deployment reporting via token-authenticated Ingest API.
- **Cloud Infrastructure & Serverless**:
  - **Amazon Web Services (AWS)**: EC2 instance discovery, ECS clusters, EKS, and CloudWatch log groups.
  - **Vercel**: Edge deployments, domains, build states, and runtime error logs.
  - **Oracle Cloud Infrastructure (OCI)**: Compute instances and Container Engine (OKE) telemetry.
- **Incident Escalation & Notification Dispatchers**:
  - **Slack**: Webhook alerts with formatted notification blocks and incident summaries.
  - **Discord**: High-priority alert dispatch with colored status embeds.
  - **Microsoft Teams**: MessageCard JSON payloads with actionable deep links.
  - **PagerDuty**: Direct Events API v2 integration with 32-character routing key validation and automatic alert triggering.
- **Telemetry & APM**:
  - **Datadog**: API/App key validation, APM telemetry, and event stream ingestion.
  - **Grafana**: Service account authentication, dashboard discovery, datasource proxying, and alert rules.
- **Encrypted Secret Storage**: All sensitive credentials (tokens, private keys, passwords) are encrypted at rest with **AES-256-GCM**.

### 5. Sovereign AIOps Root-Cause Intelligence Engine & Phase 2 Workbench
- **Zero Cloud Data Exfiltration**: Never transmits private server logs, API credentials, or stack traces to third-party public LLMs (OpenAI, Anthropic). 100% compliant with SOC2, GDPR, and HIPAA data residency requirements.
- **Multi-Domain Neural Classification & Seq2Seq Remediation**: `OpsPilot-NeuralTransformer-v2` (2-layer, 8-head Transformer with GELU activations and mean+max dual-pooling fusion across 15 failure categories) achieves **99.88% test accuracy** and **99.72% macro-F1** on **5,141 evaluation records** ([evaluation_report.json](ai-service/models/evaluation_report.json)), paired with `AIOpsSeq2SeqTransformer` for remediation guidance.
- **Sub-Millisecond ONNX INT8 Quantization**: Quantized with dynamic INT8 precision (`2.44 MB`), running in **1.32 ms mean latency** (**756.6 req/s**, **1.51× speedup** vs PyTorch FP32 in [onnx_benchmark_report.json](ai-service/models/onnx_benchmark_report.json)).
- **Continuous Learning & Drift Adaptation**: Built-in vocabulary drift detector (`/api/v1/ai/drift-check`, `retrain_job.py`) and safety-gated fine-tuning pipeline with replay buffer regularization.
- **Phase 2 AIOps Modules (Steps 1–9 — see [phase.md](phase.md))**:
  - **Unified Notification Center & AI Error Mapping**: Tool-filtered inbox (`CI/CD`, `Kubernetes`, `Docker`, `Blackbox`, `Logs`, `Deployments`, `Metrics`) with inline root-cause explanation, rescue steps, and incident grouping.
  - **Intelligent Incident Analysis & Operational Timeline**: Automated 30-minute pre-incident investigation reports (`InvestigationService`), paginated project timeline, and read-only recovery verification.
  - **Deployment Intelligence & Pre-Deploy Risk Checks**: Itemized risk scoring (`0–100`), rollout strategy recommendations, and persisted pre-deploy check calibration.
  - **Predictive Anomaly Monitoring & Alert Correlation**: Prometheus `3σ` baseline deviations, 10-minute linear saturation forecasts, cross-tool alert clustering, and blast-radius scoring (`SERVICE`, `ENVIRONMENT`, `PROJECT_WIDE`).
  - **RBAC-Scoped AI Operations Copilot**: Grounded project/incident/pipeline/deployment queries with strict `ProjectAccess` enforcement, secret redaction, deterministic fallbacks, and deep links.
  - **Guided Remediation, Capacity/AWS Cost & Persistent SLOs**: Human-approved runbook execution (`K8S_RESTART_POD`, `K8S_SCALE_DEPLOYMENT`, `DOCKER_RESTART_CONTAINER`, `PIPELINE_RERUN`, `DEPLOYMENT_ROLLBACK`) with audit trail, AWS Cost Explorer `GetCostAndUsage` sync/import, and availability/latency SLO breach attribution.

### 6. Official Node.js SDK (`@opspilot/logger`)
- Instant log forwarding and console overriding for Node.js / Express / Next.js / Serverless apps with zero boilerplate.

---

## 🗄️ Database Architecture & Flyway Migrations

OpsPilot enforces strict Third Normal Form (3NF) relational integrity across PostgreSQL. Migrations are managed deterministically with **Flyway** (`V1` through `V34` in `shared-lib`):

- **`Users`**: `(user_id PK, name, email UNIQUE, password_hash, created_at)`
- **`Roles`**: `(role_id PK, role_name UNIQUE)` — Pre-seeded: `Admin`, `Developer`, `DevOps`
- **`User_Roles`**: `(user_id FK, role_id FK)`
- **`Projects`**: `(project_id PK, project_name, slug, description, repository_url, owner_id FK->Users, environment, status, created_at)`
- **`Integrations`**: `(integration_id PK, project_id FK->Projects, name, provider, category, status, config_json, encrypted_secrets, created_at)`
- **`Deployments`**: `(deployment_id PK, project_id FK->Projects, deployed_by FK->Users NULLABLE, version, environment, status, url, deployed_at)`
- **`Pipeline_Runs`**: `(run_id PK, project_id FK->Projects, event_type, branch, commit_sha, commit_message, author, status, created_at)`
- **`Logs`**: `(log_id PK, project_id FK->Projects, integration_id FK NULLABLE, source_service, log_level, message, metadata, timestamp)`
- **`Incidents`**: `(incident_id PK, project_id FK->Projects, title, description, severity, status, created_at)`
- **`Alerts`**: `(alert_id PK, project_id FK->Projects, name, condition_type, threshold, channel_type, destination, status, created_at)`
- **`Audit_Logs`**: `(audit_id PK, user_id FK->Users, action, details, timestamp)`

---

## 📡 REST API Reference

All endpoints are served under `/api/v1/` through the Edge Gateway.

### Sovereign AI Intelligence & Diagnostics
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/api/v1/ai/query` | Authenticated | RBAC-scoped root-cause & telemetry query across projects, incidents, deployments, and pipelines |
| `POST` | `/api/v1/ai/chat` | Authenticated | Conversational copilot assistant with project/deployment evidence context |
| `POST` | `/api/v1/ai/classify` | Authenticated | Instant multi-class log classification (15 failure categories) |
| `POST` | `/api/v1/ai/classify/batch` | Authenticated | Batch log classification (up to 100 log messages per request) |
| `POST` | `/api/v1/ai/analyze-pipeline/{runId}` | Project Member | Analyze CI/CD workflow run failures and generate error/rescue insights |
| `POST` | `/api/v1/ai/drift-check` | Project Member | Evaluate OOV rate and prediction confidence drift on recent project logs |
| `GET` | `/api/v1/ai/health` | Authenticated | Sovereign inference engine health and CPU/ONNX runtime vitals |
| `GET` | `/api/v1/ai/model-info` | Authenticated | Active neural transformer specs, INT8 quantization, and accuracy metadata |
| `GET` | `/api/v1/ai/metrics` | Authenticated | Live classification metrics and PyTorch/ONNX benchmark snapshot |

### Incident Management, Investigations & Guided Remediation
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/incidents` | Project Member | List incidents filtered by project workspace or accessible scope |
| `GET` | `/api/v1/incidents/{id}` | Project Member | Retrieve detailed incident records, logs, and remediation plans |
| `POST` | `/api/v1/incidents` | Project Member | File an operational incident and trigger correlation pipelines |
| `PATCH` | `/api/v1/incidents/{id}/status` | Project Member | Update incident status (`OPEN`, `INVESTIGATING`, `MITIGATED`, `RESOLVED`, `CLOSED`) |
| `GET` / `POST` | `/api/v1/incidents/{id}/investigations` | Project Member | Inspect stored investigation history (up to 20) or generate a fresh report |
| `POST` | `/api/v1/incidents/{id}/verify-recovery` | Project Member | Run explicit-approval log-window recovery verification |
| `GET` | `/api/v1/incidents/{id}/remediations` | Project Member | Retrieve symptom-matched runbooks and remediation audit history |
| `POST` | `/api/v1/incidents/{id}/remediations/execute` | Owner, DevOps, Admin | Execute an explicitly approved remediation runbook with audit logging |

### Phase 2 Project Operations, Risk, Anomalies, Cost & SLOs
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/projects/{id}/timeline` | Project Member | Paginated unified operational timeline (deployments, commits, PRs, alerts, incidents, logs) |
| `GET` / `POST` | `/api/v1/projects/{id}/deployments/risk` (`/checks`) | Project Member | Compute itemized deployment risk score & save pre-deploy calibration checks |
| `GET` | `/api/v1/projects/{id}/anomalies` | Project Member | Retrieve Prometheus `3σ` baselines, saturation ETAs, and active anomaly signals |
| `GET` / `PUT` | `/api/v1/projects/{id}/alert-correlation` (`/config`) | Project Member | Inspect blast-radius incident clusters, recurrence stats, and correlation settings |
| `GET` / `POST` | `/api/v1/projects/{id}/capacity-cost` (`/sync-aws`, `/import`) | Project Member | Sync AWS Cost Explorer snapshots, import billing entries, and review right-sizing insights |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/v1/projects/{id}/slos` (`/{sloId}/evaluate-probe`) | Project Member | Manage persistent availability/latency/error-rate SLOs and evaluate probe samples |
| `GET` / `POST` | `/api/v1/notifications` (`/{id}/analyze`) | Authenticated | List cross-tool notifications and trigger/refresh AI error & rescue mapping |

### Authentication & Single Sign-On
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Public | Register new account (`Developer` or `DevOps`) |
| `POST` | `/api/v1/auth/login` | Public | Authenticate with credentials and receive JWT |
| `POST` | `/api/v1/auth/google-login` | Public | Single Sign-On with verified Google OAuth `idToken` |
| `GET` | `/api/v1/auth/me` | Authenticated | Retrieve current session profile and active roles |

### Project Workspace Management
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/projects` | Authenticated | List all projects owned by or visible to caller |
| `GET` | `/api/v1/projects/{id}` | Authenticated | Retrieve project details |
| `POST` | `/api/v1/projects` | Developer, Admin | Create a new project workspace |
| `PUT` | `/api/v1/projects/{id}` | Owner, Admin | Update project configuration |
| `DELETE` | `/api/v1/projects/{id}` | Owner, Admin | Teardown project workspace and linked resources |

### Connectors & Integrations
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/projects/{id}/integrations` | Project Member | List all configured connectors |
| `POST` | `/api/v1/projects/{id}/integrations` | Project Member | Add connector (`DOCKER`, `KUBERNETES`, `GITHUB`, `JENKINS`, `APP_LOGS`) |
| `POST` | `/api/v1/projects/{id}/integrations/{iid}/test` | Project Member | Validate connectivity and update health status |
| `GET` | `/api/v1/projects/{id}/integrations/{iid}/resources` | Project Member | Query available containers, namespaces, or pods |
| `DELETE` | `/api/v1/projects/{id}/integrations/{iid}` | Project Member | Disconnect and purge connector configuration |

### Continuous Deployment & CI/CD Pipelines
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/projects/{id}/deployments` | Project Member | Retrieve historical deployments and environments (`production`, `staging`) |
| `POST` | `/api/v1/projects/{id}/deployments` | Project Member | Trigger or register a deployment event |
| `GET` | `/api/v1/projects/{id}/pipelines` | Project Member | Query CI/CD pipeline runs, branch commits, and build status |
| `POST` | `/api/v1/projects/{id}/pipelines` | Project Member | Register pipeline execution status or webhook events |

### Multi-Channel Alerting & Notifications
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/alerts` | Project Member | Query configured alerting policies and thresholds |
| `POST` | `/api/v1/alerts` | Project Member | Create alerting rule mapped to Slack, Discord, Teams, or PagerDuty |
| `POST` | `/api/v1/alerts/{id}/test` | Project Member | Dispatch test alert payload with rich formatting and deep links |

### Ingestion & Live Log Streaming
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/api/v1/ingest/{projectId}` | Bearer Token | Ingest application logs (JSON array, NDJSON, plain text) |
| `POST` | `/api/v1/ingest/webhook/{token}` | Webhook Token | External log webhook ingestion URL |
| `POST` | `/api/v1/ingest/{projectId}/deployments` | Bearer Token | CI deployment reporting endpoint |
| `GET` | `/api/v1/projects/{id}/logs` | Project Member | Query historical indexed logs with pagination and filters |
| `GET` | `/api/v1/projects/{id}/logs/stream` | Project Member | Real-time Server-Sent Events (SSE) log stream |

### Platform Administration & Governance
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/overview` | Admin | Cross-workspace metrics, user distribution, and health vitals |
| `GET` | `/api/v1/admin/projects` | Admin | Global project registry for containment and governance |
| `GET` | `/api/v1/admin/audit-logs` | Admin | Platform-wide security and operational audit trail |
| `GET` | `/api/v1/admin/settings` | Admin | View rate limiting and system-wide policies |
| `PUT` | `/api/v1/admin/settings` | Admin | Update system policies and ingestion caps |

---

## 📂 Repository Directory Layout

OpsPilot is maintained with a clean, modular structure:

```
OpsPilot/
├── ai-service/                # Sovereign FastAIOps Python service (FastAPI, PyTorch, ONNX INT8)
│   ├── data/                  # Unified LogHub production telemetry dataset (32k+ records)
│   ├── models/                # Quantized ONNX champion model, tokenizer, and weights
│   ├── engine.py              # Sub-millisecond inference engine & tokenization pipeline
│   ├── retrain_job.py         # Drift detection & continuous retraining pipeline
│   ├── service.py             # REST API for inference, diagnosis, and copilot chat
│   └── test_ai_service.py     # Comprehensive test suite & latency benchmarks
├── backend/                   # Spring Boot 3.2.5 multi-module microservices
│   ├── core-service/          # Auth, RBAC, projects, CI/CD, deployments, incidents & alerts
│   ├── observability-service/ # High-throughput log ingest, Loki/Prometheus routing & AI proxy
│   ├── log-watcher-service/   # Fabric8 Kubernetes pod watcher & SSE buffer
│   └── shared-lib/            # Common domain entities, Flyway V1-V34, AES-256 secret vault
├── frontend/                  # React 19 + TypeScript + Tailwind CSS v4 SPA
│   └── src/
│       ├── components/        # Global AiCopilotDrawer, LogViewer, Metrics & Charts
│       ├── pages/             # Project-first workspaces, incidents, telemetry, governance
│       └── lib/               # Custom event bus, virtualized log buffer, SSE client
├── docs/                      # Architectural specs, provider guides, and migration baselines
├── k8s/                       # Kubernetes manifests and Kustomize templates
├── scripts/                   # Database maintenance, role verification, and testing scripts
├── sdks/opspilot-node/        # Official Node.js SDK (@opspilot/logger)
├── docker-compose.yml         # Containerized local orchestration
└── README.md                  # System architecture, API documentation, and setup guide
```

---

## 📦 Official Node.js SDK (`@opspilot/logger`)

The OpsPilot Node.js SDK allows developers to stream structured application logs to OpsPilot with zero manual log piping:

```bash
npm install opspilot-logger
```

### Usage Example
```javascript
const { initOpsPilot } = require('opspilot-logger');

// Initialize once at the top of your index.js / server.js
initOpsPilot({
  webhookUrl: 'https://opspilot.jestin16.dev/api/v1/ingest/webhook/<YOUR_TOKEN>',
  sourceService: 'orders-microservice',
  batchSize: 10,         // Batch before flushing (default: 10)
  flushIntervalMs: 5000  // Maximum flush delay (default: 5000ms)
});

// All standard console output is captured and sent to OpsPilot
console.log("Order processed successfully", { orderId: "ORD-9481", amount: 149.99 });
console.error("Payment gateway timeout", { gateway: "Stripe", attempt: 3 });
```

---

## 🎨 Locked Dark Theme Design Tokens

OpsPilot adheres strictly to a high-contrast dark theme optimized for technical operations:

| Token Name | Hex Code | Purpose |
|---|---|---|
| **Main Background** | `#060B18` | Root application background |
| **Card Background** | `#0F1B2E` | Container cards, panels, and modal backdrops |
| **Panel Secondary** | `#13233B` | Table headers, dropdown menus, and input fields |
| **Borders** | `#1E2D45` | Component dividers, gridlines, and card borders |
| **Primary Accent** | `#38BDF8` | Buttons, navigation links, and primary signals (Sky Cyan) |
| **AI / Diagnostic Accent** | `#A78BFA` | Root-cause analysis, assistant widgets (Violet) |
| **Warning Accent** | `#F59E0B` | Critical alerts, threshold warnings (Amber) |
| **Primary Text** | `#F8FAFC` | Headings, labels, and table typography |
| **Muted Text** | `#94A3B8` | Subtitles, timestamps, and metadata |

---

## 🚀 Quickstart & Setup Guide

### Option 1: Docker Compose (Recommended)

Start the entire microservices stack with a single command:

```bash
# 1. Clone repository
git clone https://github.com/jestin-16/OpsPilot.git
cd OpsPilot

# 2. Configure environment variables
cp .env.example .env
# Ensure JWT_SECRET and OPSPILOT_ENCRYPTION_KEY are populated:
# openssl rand -base64 48 -> JWT_SECRET
# openssl rand -base64 32 -> OPSPILOT_ENCRYPTION_KEY

# 3. Launch full stack
docker compose up -d
```

#### Access Points:
- **Web Dashboard**: `http://localhost:80` (or `http://localhost:8080`)
- **API Gateway**: `http://localhost:8080/api/v1/`
- **PostgreSQL Database**: `localhost:5432` (`opspilot` / `opspilot`)

#### Optional Monitoring Stack:
Launch Prometheus, Grafana, and Blackbox Exporter:
```bash
docker compose --profile monitoring up -d
```
- **Grafana Dashboard**: `http://localhost:3000` (Default login: `admin` / `${GRAFANA_ADMIN_PASSWORD}`)
- **Prometheus Metrics**: `http://localhost:9090`

---

### Option 2: Local Development Setup

#### Prerequisites
- **Java 17+** (JDK 17 or JDK 21)
- **Maven 3.9+** (or use `./mvnw`)
- **Node.js 18+ & npm**
- **Python 3.12+** (for `ai-service`)
- **Docker Engine** (for local PostgreSQL, Loki, and Prometheus)

#### 1. Start Infrastructure Services
```bash
docker compose up -d postgres loki prometheus
```

#### 2. Run Sovereign AI Service
```bash
cd ai-service
source .venv/bin/activate
uvicorn service:app --host 0.0.0.0 --port 8086 --reload
```

#### 3. Run Backend Microservices
```bash
cd backend

# Run Core Service
./mvnw spring-boot:run -pl core-service

# Run Observability Service (in separate terminal)
./mvnw spring-boot:run -pl observability-service

# Run Log Watcher Service (in separate terminal)
./mvnw spring-boot:run -pl log-watcher-service
```

#### 4. Run Frontend Development Server
```bash
cd frontend
npm install
npm run dev
```
The Vite development server will open at `http://localhost:5173`.

---

## 🧪 Automated Testing & Verification

### Frontend Test Suite
Covers authentication forms, virtualized logs, SSE parser, deployment modals, Notification Center AI Rescue, Incident Investigations, Guided Remediation, Operational Timeline, Deployment Risk, and AI Copilot:
```bash
cd frontend
npm test
```
*Verified result (2026-12-17): 33 test files, 228 passing tests.*

### Frontend Lint, Typecheck & Production Build
```bash
cd frontend
npm run lint && npm run build
```
*Verified result (2026-12-17): `oxlint` 0 errors (2 warnings), `tsc -b && vite build` transformed 2,677 modules cleanly.*

### Backend Microservices Tests
Runs unit and integration tests across all Spring Boot modules:
```bash
cd backend
./mvnw test
```
*Verified result (2026-12-17): 576 passing tests (`shared-lib`: 241, `core-service`: 179, `observability-service`: 136, `log-watcher-service`: 20).*

### Sovereign AI Model Benchmarks & Pytest Suite
```bash
cd ai-service
.venv/bin/pytest -q
```
*Verified result (2026-12-17): 20/20 passing tests. ONNX INT8 inference benchmarked at 1.32 ms mean latency (756.6 req/s, 2.44 MB model size).*

### Phase 2 End-to-End Acceptance Check (PostgreSQL 15 + Prometheus + AI Service)
```bash
python3 verification/scripts/phase2_investigations.py
```
*Verified result (2026-12-17): Applies Flyway `V1`–`V34` on disposable PostgreSQL 15, validates scoped investigations, alert rollback/retry, Prometheus anomaly forecasts, deployment risk calibration, alert correlation config, remediation approval/RBAC, AWS billing import, persistent SLO probe attribution, and live ONNX INT8 neural/Copilot integration.*

---

## 🌐 Production Hosting & Edge Deployment

OpsPilot is hosted in production at **[https://opspilot.jestin16.dev](https://opspilot.jestin16.dev)** using a zero-trust edge topology:
1. **Edge Network**: Cloudflare acts as the global edge proxy, handling SSL termination, DDoS protection, and rate limiting.
2. **Secure Ingress**: Cloudflare Tunnel securely relays traffic directly to the local Nginx ingress container without exposing public ports.
3. **Container Isolation**: Internal microservices communicate over an isolated Docker network.

---

## 📄 License & Authors

OpsPilot is created and maintained by **[jestin-16](https://github.com/jestin-16)**.  
Licensed under the [MIT License](LICENSE).
