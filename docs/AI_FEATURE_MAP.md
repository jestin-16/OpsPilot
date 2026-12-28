# OpsPilot AI feature map

Open **Copilot → Inspect sovereign model specs → mapped features** to see the feature groups reported by the running service. The [capability registry](../ai-service/engine.py) describes supported model inputs and tools. The table below identifies where OpsPilot actually calls them. A supported class does not imply that a data source is connected, a user has access, or a model has observed a particular event.

## Request paths

The [drawer](../frontend/src/components/AiCopilotDrawer.tsx) calls `POST /api/v1/ai/query` through [the frontend client](../frontend/src/services/api.ts). [AiAssistantService](../backend/observability-service/src/main/java/com/opspilot/service/AiAssistantService.java) resolves project scope and dispatches deployment, incident, pipeline and project questions. The agent can request scoped reads through [AgentToolExecutor](../backend/observability-service/src/main/java/com/opspilot/service/AgentToolExecutor.java). The browser never needs the Python service URL. The short endpoint names below refer to the [model service routes](../ai-service/service.py) under `/api/v1/ai`.

| Capability | Product surface and entry point | What the implementation does |
| --- | --- | --- |
| Log classification | Logs, project log viewer, source streams | Classify Errors sends a batch. Ingestion enriches up to five severe entries per input batch. Redacted requests reach `classify` or `classify/batch`. Stored metadata and live events carry the same fault label. |
| Deployment diagnostics | Deployments, deployment details, Operations, timeline | Ask about a deployment ID. The backend correlates logs and deployment evidence. `diagnose` samples up to 25 nonblank entries and selects a fault for explanation. An empty sample cannot verify health. |
| Deployment risk | Operations release checks, project deployments | The visible score comes from `/projects/{project}/deployments/risk`. The separate `assess-risk` API combines classified logs with supplied incident, alert, pipeline, SLO, cost and change signals. The UI does not automatically call it. Neither score is a calibrated failure probability. |
| CI/CD | GitHub activity, pipelines, run detail, pipeline log inspector | The frontend requests `/cicd/runs/{id}/analyze`. Pipeline analysis uses `analyze-pipeline`, failed-step evidence, classification and CI-specific rules. Copilot can review an accessible run. |
| Error notifications | Dashboard issues, live ticker, notification center | Cross-tool error enrichment uses `analyze-error`. Users can send the selected issue to Copilot. A notification is evidence of an event, not proof of its cause. |
| Kubernetes | Cluster overview, pods, Kubernetes logs | Project pod tools and log evidence support OOM and restart-loop triage. Live state comes from connected sources. An action proposal still needs approval. |
| Docker | Containers, runtime logs, image build failures | Runtime and build errors can reach the classifier via log, notification and pipeline paths. No standalone container control tool is registered. |
| Blackbox | Monitoring and synthetic probes | Probe failures, upstream refusal and network errors can be classified from events. The probe system measures availability. |
| Whitebox | Monitoring, metrics, dashboard and Operations | Project metrics tools supply measurements. Event classification can identify anomaly, resource and warning signals. Classifier confidence is independent of measured utilization. |
| SLOs | Operations and project reliability | Project SLO reads supply targets and observed state. Budget breaches can be classified. Risk scoring uses a supplied burn rate. |
| Capacity and cost | Operations, project cost and capacity views | Project cost tools read snapshots. Cost anomalies can appear in logs and notifications. Risk scoring accepts a supplied cost change. Missing billing data cannot establish savings. |
| Incident investigation | Incidents, investigations, guided remediation | Scoped incident evidence supports cause summaries, runbook suggestions and deep links. Proposal execution uses the existing separate approval and permission checks. |
| Copilot | Dashboard, project pages, common drawer | `chat` summarizes evidence and `agent` supports tool selection. Ollama is optional. Chat history resets on project change and late replies are ignored. |
| Governance | Admin dashboard and Copilot model details | `health`, `model-info`, `metrics`, `capabilities` and `drift-check` expose readiness, evaluation results, class coverage and drift. Admin benchmark latency is an offline measurement. |

The landing page, sign-in, registration, email verification, profile, security settings, user management, project creation, provider setup and guide have no independent inference requirement. Credentials, permissions, integration configuration and audit records remain application responsibilities. Project selection sets scope for subsequent requests.

## Output contract

The canonical, version-controlled 22-class taxonomy contract lives at [aiops_taxonomy.json](../ai-service/contracts/aiops_taxonomy.json) (outside the Git-ignored `ai-service/models/` directory). It preserves the trained classifier's exact label order and `cat2idx` mapping (including `NORMAL_TELEMETRY` at index `14`). The runtime can use ONNX INT8, ONNX FP32 or PyTorch. A signature correction has no probability for the corrected class, so the API uses zero confidence. The UI omits fabricated percentages. The optional remediation generator and language model have separate availability.

| Family | Labels |
| --- | --- |
| Baseline and general events | `NORMAL_TELEMETRY`, `GENERAL_ERROR`, `WARNING_ANOMALY`, `SERVICE_CRASH` |
| Application and database | `AUTHENTICATION_FAILURE`, `CONFIG_FILE_ERROR`, `NODEJS_UNHANDLED_REJECTION`, `POSTGRESQL_DEADLOCK`, `SPRING_BOOT_FLYWAY_MISMATCH`, `SPRING_BOOT_HIKARICP` |
| Network and probes | `BLACKBOX_PROBE_FAILURE`, `NETWORK_CONNECTION_FAILURE`, `NGINX_UPSTREAM_REFUSED` |
| Delivery and runtime | `CI_BUILD_TEST_FAILURE`, `CI_PIPELINE_GOVERNANCE_FAILURE`, `DOCKER_RUNTIME_FAILURE`, `KUBERNETES_CRASHLOOP_BACKOFF`, `KUBERNETES_OOM_KILLED` |
| Reliability and cost | `CAPACITY_COST_ANOMALY`, `METRIC_ANOMALY_SPIKE`, `RESOURCE_EXHAUSTION`, `SLO_ERROR_BUDGET_BREACH` |

`UNCLASSIFIED` is a separate unavailable or empty-input result with severity `UNKNOWN`. It must never become a healthy prediction or a fault badge. Batch results preserve request order. Send at most 100 entries per request. The gateway returns HTTP 400 for oversized batches and FastAPI returns HTTP 422.

## Reproduce the checks

Run these commands from the repository root with the project dependencies and local model files installed.

```bash
(cd ai-service && OLLAMA_BASE_URL='' .venv/bin/python -m pytest -q test_ai_service.py)
(cd backend && ./mvnw -B test)
(cd frontend && npm run lint && npm run build && npm test)
```

The model tests cover local artifacts, hard negatives, held-out examples, missing artifacts and API contracts. The backend and UI tests use fixtures for external services. These checks do not measure production accuracy or exercise a live remediation. See the [Antigravity prompts](ANTIGRAVITY_PROMPTS.md) for follow-up work.
