# OpsPilot — Phase 2 implementation and verification

**Project** AJC25MCA-2035 · **Author** Jestin Shaji · **Scrum Master** Ms. Susmin Mariam Chacko (Assistant Professor, Dept. of Computer Applications)

**30 December 2026 · Reviewed through `a376e87` on `main`**

All nine Phase 2 steps are implemented. The [database migrations](backend/shared-lib/src/main/resources/db/migration) reach V39. The next milestone is to verify the target environment, starting with the Compose stack and project-level telemetry. Live provider actions and production calibration remain open.

| Workstream | Status | Evidence or next action |
| --- | --- | --- |
| W1 · Phase 2 baseline | Complete | `6991ff6` delivered Steps 1–9 and migrations through V34. |
| W2 · Notification coverage and delivery | Complete in local tests | `9b89ecf` connected the remaining sources. `842630e` added per-user read receipts, paginated feeds and retry safeguards. External channels used test doubles. |
| W3 · Live verification and calibration | In progress | V35 updated default thresholds. Verify the target stack, connected providers, Ollama and production data. |
| W4 · Browser tests and scheduled checks | Implemented | Eight browser scenarios passed on an isolated stack. Verify the opt-in probe and drift checks against live services. |
| W5 · Phase 3 | Proposed | Review incident retrieval, model retraining and streaming log triage after Phase 2 validation. |

## From an alert to an approved rescue

1. **Inspect the signal.** Start with the failed CI job, pod, container, probe, deployment, log or metric. The [notification service](backend/shared-lib/src/main/java/com/opspilot/service/ErrorNotificationAiService.java) masks sensitive fields and supplies an AI explanation or fallback guidance.
2. **Triage in [Notification Center](frontend/src/pages/NotificationCenter.tsx).** Select a project, filter by tool or unread status, and group related alerts by incident. Use **Load more** for older results. **Refresh AI Rescue** requests a new analysis.
3. **Check the evidence.** For a linked incident, select **Investigate incident** and compare the saved reports with the project timeline. **Investigate and save** examines the 30 minutes leading up to the incident. Recent commits and deployments establish timing alone.
4. **Review the proposed action.** When the notification has both a project and an incident, **Open Guided Remediation** opens the relevant incident. Review the runbook, target, required role and expected impact. [RemediationService](backend/core-service/src/main/java/com/opspilot/service/RemediationService.java) checks authorization and explicit approval before execution and records the result in `remediation_executions` and `audit_logs`.

## Phase 2 roadmap and academic scope

Step 1 provides the shared inbox. Step 2 combines Modules 1 and 3. Step 3 covers Module 2. Steps 4–9 follow the academic module numbering.

| Step | Module | What users can do | Main implementation |
| --- | --- | --- | --- |
| 1 | Shared inbox | Inspect GitHub activity and failed pipeline steps, filter cross-tool alerts and request AI Rescue. | [Notification Center](frontend/src/pages/NotificationCenter.tsx), [notification API](backend/observability-service/src/main/java/com/opspilot/controller/NotificationController.java) |
| 2 | 1 · Incident analysis | Compare error bursts, workload failures and recent changes across the latest 20 investigation reports. | [InvestigationService](backend/core-service/src/main/java/com/opspilot/service/InvestigationService.java) |
| 2 | 3 · Operational insights | Browse project history and correlate deployments, incidents and operational signals. | [ProjectTimelineController](backend/core-service/src/main/java/com/opspilot/controller/ProjectTimelineController.java) |
| 3 | 2 · Deployment intelligence | Review risk factors and rollout guidance, then save a check for the next matching completed manual deployment. | [DeploymentRiskService](backend/core-service/src/main/java/com/opspilot/service/DeploymentRiskService.java) |
| 4 | 4 · Predictive monitoring | Compare CPU, memory, network egress, HTTP errors and latency with Prometheus baselines. Inspect projected saturation and active anomalies. | [MetricDetector](backend/core-service/src/main/java/com/opspilot/service/MetricDetector.java) |
| 5 | 5 · AI operations assistant | Ask scoped questions about projects, incidents, pipelines or deployments. Inspect tool results and review proposed actions. | [Copilot drawer](frontend/src/components/AiCopilotDrawer.tsx), [AiAssistantService](backend/observability-service/src/main/java/com/opspilot/service/AiAssistantService.java) |
| 6 | 6 · Alert correlation | Group related alerts within a configurable time window, rank impact and review recurrence by service and environment. | [IncidentCorrelationService](backend/core-service/src/main/java/com/opspilot/service/IncidentCorrelationService.java) |
| 7 | 7 · Guided remediation | Review and approve Kubernetes, Docker, pipeline rerun or rollback actions and inspect the audit history. | [Guided remediation](frontend/src/components/GuidedRemediation.tsx) |
| 8 | 8 · Capacity and cost | Compare AWS Cost Explorer snapshots or billing imports with utilization and review right-sizing estimates. | [AwsCostService](backend/core-service/src/main/java/com/opspilot/service/AwsCostService.java) |
| 9 | 9 · Service health and SLOs | Set availability, latency and error-rate objectives. Review budget burn and links to recent incidents, releases and commits. | [SloService](backend/core-service/src/main/java/com/opspilot/service/SloService.java) |

## W2 · Notification coverage and reliability

| Completed path | Behavior |
| --- | --- |
| W2.1 · Source mapping | The in-app channel maps known event types to tools so routing survives changes to alert wording. |
| W2.2 · Generic webhook logs | Project logs pass through ingestion for masking, classification and streaming. Severe bursts can trigger correlated alerts. |
| W2.3 · CI webhooks | Failed pipeline notifications retain provider identity and link to GitHub activity or the pipeline run. |
| W2.4 · Blackbox and SLOs | Probe failures use a cooldown. New SLO breaches route to Blackbox or Metrics and carry an incident link when available. |
| W2.5 · Kubernetes | The [pod monitor](backend/core-service/src/main/java/com/opspilot/service/KubernetesPodHealthMonitor.java) checks for failed pods, restart loops and out-of-memory kills. |
| W2.6 · Remediation | Linked notifications open the incident investigation or guided remediation directly. |

### Changes since the source coverage milestone

- **V36** added indexes for inbox polling, delivery lookups and webhook bursts.
- **V37** added [per-user broadcast receipts](backend/shared-lib/src/main/resources/db/migration/V37__notification_read_receipts.sql). Reading a broadcast leaves other users' inboxes unchanged. Older broadcasts may reappear unread because the previous shared flag did not identify the reader. Private read history is preserved.
- **V38** supports the [paginated inbox](docs/NOTIFICATION_PERFORMANCE.md). Under `/api/v1/notifications`, `/feed` returns 25 items by default, `/summary` counts the full authorized scope and `/groups/{projectId}/{incidentId}` loads group members on demand. Project views include authorized global notices.
- **V39** improves [external delivery retries](docs/NOTIFICATION_DELIVERY_RELIABILITY.md). The database excludes ineligible rows before applying the batch limit. Workers claim deliveries individually and recheck ownership and policy before sending. A provider that accepts a message before a timeout may receive it again if it cannot deduplicate retries.

On the reported PostgreSQL 15 fixture with 12,000 notifications, the workspace owner's first 25 items took **2.21 ms** at the median. The legacy request returned all 6,014 visible rows in **237.47 ms** at the median. Walking the entire paginated feed returned those 6,014 rows with zero duplicates. These measurements describe the local fixture.

## AI diagnostics and model checks

The [AI feature map](docs/AI_FEATURE_MAP.md) connects the React interface and Spring services to the Python runtime. The [22-class taxonomy](ai-service/contracts/aiops_taxonomy.json) defines the label order. Empty or unavailable input yields `UNCLASSIFIED`. The deployment risk panel uses the project risk endpoint and presents a heuristic score. The separate AI risk API accepts supplied signals.

Both [CI](.github/workflows/ci.yml) and [CI/CD](.github/workflows/ci-cd.yml) run the source contract suite without model weights. The model contract check requires provisioned artifacts under `ai-service/models/`. Copilot can use Ollama or its deterministic planner. Check `ready`, `ollama_ready` and `agent_mode` separately when diagnosing runtime availability.

## Verification record

### Local checks on 30 December 2026

All **40 tests passed** against `a376e87`. The [source contracts](tests/test_ai_feature_contract.py) contributed nine tests, the [local model contract](tests/test_ai_model_contract.py) one and the [AI service](ai-service/test_ai_service.py) 30 with Ollama disabled.

Run from the repository root with the AI virtual environment and local model artifacts installed.

```sh
ai-service/.venv/bin/python -m pytest -q tests/test_ai_feature_contract.py tests/test_ai_model_contract.py
(cd ai-service && OLLAMA_BASE_URL='' .venv/bin/python -m pytest -q test_ai_service.py)
```

### Previously recorded integration results

The [delivery reliability report](docs/NOTIFICATION_DELIVERY_RELIABILITY.md) records these results for the December delivery changes. External channels used mocks. The browser suite used synthetic telemetry and stopped at the approval gate.

| Suite | Recorded result |
| --- | --- |
| Frontend | Lint and production build passed. Vitest passed 333 tests across 42 files. |
| Default Maven build | 765 tests passed across four modules. Nine optional PostgreSQL or benchmark tests were skipped. |
| PostgreSQL 15 | Four retry tests and four read-state tests passed separately on disposable databases. |
| W4.1 · [Phase 2 browser suite](tests/test_phase2_e2e.py) | 8 of 8 passed on an isolated nine-service stack, covering authentication, roles, project isolation, inbox actions, remediation approval, operations panels, Copilot recovery and mobile themes. |

The [investigation acceptance script](verification/scripts/phase2_investigations.py) exercises synthetic telemetry, cross-project access checks, report history, notification rollback and retry, risk, correlation, billing imports and SLO attribution. Run `python3 verification/scripts/phase2_investigations.py` with Java 17, Docker and the AI artifacts available.

## Remaining Phase 2 work

### W3 · Target environment and calibration

- [x] **W3.1 · Seed thresholds.** [V35](backend/shared-lib/src/main/resources/db/migration/V35__calibrate_default_alert_rules.sql) raises untouched global defaults to 85% of one CPU core and 512 MiB for memory while preserving custom rules.
- [ ] **W3.2 · Stack startup.** Run `./start.sh --build` in the target environment. Verify the gateway, `/api/v1/auth/health` and AI readiness through the configured ingress.
- [ ] **W3.3 · Telemetry.** Confirm Prometheus project, environment and source labels, pod phases and HTTP request and latency series. Check that missing data appears as unavailable. Trace a live log through ingestion to the inbox.
- [ ] **W3.4 · Providers.** Use isolated targets for approved Kubernetes, Docker and CI actions. Compare the before and after states in the audit log. Verify AWS Cost Explorer access and test external notification delivery with designated recipients.
- [ ] **W3.5 · Calibration.** Collect at least ten linked deployment checks per environment and seven days of Prometheus data. Compare risk tiers with observed failures and review false positives before adjusting thresholds.
- [ ] **W3.6 · Copilot.** Repeat workspace, authorized and denied project queries with Ollama reachable and unavailable. Confirm tool evidence stays in scope and proposed actions await approval.

### W4 · Scheduled checks

- [ ] **W4.2 · Probe SLOs.** Enable `opspilot.slo.scheduled-probe-enabled` in core-service. Verify the [five-minute evaluator](backend/core-service/src/main/java/com/opspilot/service/ScheduledProbeSloEvaluator.java) against Blackbox Exporter and check how it handles missing samples.
- [ ] **W4.3 · AI drift.** Enable `opspilot.ai.drift-monitor-enabled` in observability-service. Verify the [hourly drift check](backend/observability-service/src/main/java/com/opspilot/scheduler/AiDriftMonitorScheduler.java) and six-hour alert cooldown. Both scheduled checks default to disabled.

## W5 · Proposed Phase 3 work

- Retrieve resolved incidents, prior investigations and reviewed runbooks for Copilot answers.
- Connect reviewed feedback to retraining and require model evaluation before promotion.
- Route severe pod log bursts from the log watcher into ingestion and incident correlation.
