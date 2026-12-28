# OpsPilot Phase 2 Autonomous Execution Progress

- **Session started:** `2026-12-27T21:43:56+05:30`
- **Last updated:** `2026-12-27T23:10:00+05:30`
- **Status:** Completed Priorities 1–7 plus second deep reliability, memory-bound, timeout, and AI agent fault-injection pass; all locally achievable Phase 2 work is verified green. Remaining items are strictly external infrastructure blockers.

## Preserved Uncommitted User Work

- `frontend/src/pages/AuthPage.tsx`, `frontend/src/styles/auth.css`, `frontend/src/components/LoginWorkstation.tsx`, `frontend/src/components/LoginWorkstation.css` (preserved untouched).
- Trained AI model artifacts (`ai-service/models/*`) and datasets (`ai-service/data/*`) preserved untouched.
- Pre-existing host Docker containers (`opspilot-*`) untouched. Zero temporary `opspilot-e2e-*` or `opspilot-v36-check-*` containers remain.

## Completed & Verified Milestones

### Priority 1 — Permanent E2E Automation (Workstream W4.1) — VERIFIED (8/8 PASS)
- `tests/webdriver_client.py`: Zero-dependency W3C WebDriver HTTP client driving `/usr/bin/chromedriver` + `/usr/bin/chromium` from `ai-service/.venv`.
- `tests/isolated_stack.py`: Disposable 9-service Docker Compose harness (`tmpfs` Postgres/Loki/Prometheus, random credentials, dynamic loopback port, seeded OpenMetrics memory-pressure series, read-only mounts, `stop_ai()`/`start_ai()`, automatic `down -v --remove-orphans`).
- `tests/test_phase2_e2e.py`: **8/8 PASSED in `109.59s`** covering:
  1. Unauthenticated redirect, public signup, login, server-side refresh cookie revocation + expired JWT clearing `opspilot_token` & `opspilot_current_project` and redirecting to `/login`.
  2. RBAC (`Developer` redirected from `/admin` & `/users`; `Admin` sees `Sovereign AI Engine` & runs drift check).
  3. `ProjectSwitcher` switching (`Alpha Checkout` → `Beta Billing`) with `localStorage['opspilot_current_project']` sync and cross-tenant isolation (`403` APIs + empty UI).
  4. Notification Center filtering (`Logs & Alerts`, `Probes`), incident grouping toggle, search, `Reset filters` button, and AI Rescue refresh preserving `SYSTEM_LOGS` without hallucinating SLO breach.
  5. Investigation evidence refresh & Guided Remediation approval gate (unapproved `400`, outsider `403`, checkbox gate — zero real executions).
  6. Live Operations Deployment Risk checks, Prometheus anomaly detection (`#2`), AWS cost import (`$88.50`), and persisted `Iso Probe SLO` breach attribution (`500× burn`).
  7. Copilot model specs, scoped SLO evidence, live `ai-service` outage fallback, and recovery (`ready=true`, `classes=22`, `KUBERNETES_OOM_KILLED`).
  8. Light/dark theme toggle persistence (settled screenshots inspected) and mobile `390x844` / `320x740` overflow checks.
- Updated `tests/conftest.py`, guarded 3 legacy Selenium suites with `pytest.importorskip("selenium")`, and documented commands in `tests/README.md`.

### Priority 2 & 6 — Functional Audit, UX & Theme Consistency — VERIFIED
- **Multi-viewport audit (`23 routes × 6 widths`: `320, 390, 768, 1024, 1366, 1920px` = `138` real Chromium checks):** **`OVERFLOW_COUNT=0`**.
- **Settled light & dark theme screenshots inspected** for `/notifications`, `/admin`, `/users`, `/docker`, `/blackbox`, `/logs`, `/profile`, `/settings/security`.
- **Key real defects fixed:**
  - `SidebarLayout.tsx`: Removed hardcoded fabricated `1ms SLM` badge.
  - `api.ts`: Fixed wrong storage key (`opspilot_current_project_id` → `opspilot_current_project`) on `401` refresh expiry; cleared `opspilot_has_session`; skipped refresh on `/auth/logout`; avoided redirecting from public paths.
  - `AuthProvider.tsx` & `AuthContext.tsx`: Added `queryClient.clear()` in `clearSession()` (tenant cache isolation) and optional `updateUser` callback so `ProfilePage` updates sidebar identity immediately.
  - `ProjectProvider.tsx` *(caught by `test_03`!)*: Tracked `lastRouteIdRef` so route-sync `useEffect` never reverts an explicit `selectProject(newId)` back to the old `routeId` before React Router commits navigation.
  - `SourceReliability.tsx` *(caught by `test_06`!)*: Removed `sources` from load `useEffect` dependency array (`loadedProjectRef` guards duplicates) so fast `reliabilitySources()` no longer cancels in-flight `getSlos()` and drops all SLOs! Also surfaced honest text (`No live HTTP telemetry yet · Recorded breach below`) when probe breaches exist without live HTTP telemetry.
  - `AiCopilotDrawer.tsx`: SPA `<Link>` with `isSafeInternalPath()`, double-click (`runningProposalsRef`) & project-switch (`conversationGenRef`) guards, strict proposal target validation, backend `errorMessage`, explicit capability error/empty states, `prefers-reduced-motion`, hidden-tab health polling pause, truncated architecture `title`.
  - `Pipelines.tsx`, `PredictiveAnomalyPanel.tsx`, `AlertCorrelationPanel.tsx` (fixed 5s retry storm), `CapacityCostPanel.tsx`, `GuidedRemediation.tsx`, `IncidentManagement.tsx`, `NotificationCenter.tsx`, `LiveOperations.tsx`, `OperationalInsights.tsx`, `DeploymentsPage.tsx`, `AdminGovernance.tsx`, `AdminProjectManagement.tsx`, `WhiteboxMonitoring.tsx`, `BlackboxMonitoring.tsx` (fixed `sloMutationRef` race), `GithubActivity.tsx` (monotonic `loadSeqRef` race guard).
  - `UserManagement.tsx`: Converted full page + Edit/Create/Delete modals to theme tokens, `togglingUserId` guard, fixed pluralization (`1 identity` vs `N identities`).
  - `LogSources.tsx`: Converted cards + both modals to theme tokens, replaced native `alert()` calls with inline error banners, added icon button `aria-label`s.
  - `LiveProjectDashboard.tsx`: Replaced native `alert()` commit-sync popups with dismissible inline notice banner, fixed log contrast tokens.
  - `Projects.tsx`: Replaced native `alert()` on delete with inline modal error, surfaced deployment-load error instead of `console.error`, added delete button `aria-label`.
  - `LogManagement.tsx`: Added filter `aria-label`s, keyboard `Enter`/`Space` row activation, `Escape` dismissal + `role="dialog"` on detail drawer.
  - `DeploymentDetail.tsx`: Distinguished real load errors (+ Retry) from HTTP `404` (`Deployment not found.`), fixed back-button `aria-label`, theme-safe error/simulated banners.
  - `SecuritySettings.tsx` *(caught in light screenshot!)*: Fixed role `<select>` matching `ROLE_ADMIN`/`ROLE_DEVOPS` literally instead of `hasRole(...)` (previously showed `Developer` for Admin/DevOps accounts!). Removed stale `Email OTP Verification` copy.
  - `ProjectLogs.tsx` *(caught in light screenshot!)*: Fixed invisible dark `text-op-accent` link inside always-dark console empty state (`text-emerald-300 hover:text-emerald-200`).

### Priority 3 — AI Engine, Contracts, Evaluation & Risk Commentary — VERIFIED
- `verification/scripts/eval_ai_models.py` (outputs in `output/ai_eval_2026_12_27/` and `output/ai_eval_2026_12_27_post/`).
- **Leakage audit (honest):** `259 / 1197` (`21.64%`) normalized template overlap train vs `heldout_test_split.jsonl`; `ood_exact_in_master = 0/47`, `ood_template_in_train = 4/47`. Benchmarks measure synthetic/curated consistency, **not** production accuracy.
- **Parity & CPU latency:** PyTorch vs ONNX FP32 `100.00%`, PyTorch vs ONNX INT8 `99.935%`. ONNX INT8 batch-1 p50 `1.355ms` (p95 `1.479ms`), batch-100 p50 `81.623ms` (p95 `85.045ms`).
- **Fixes in `ai-service/engine.py` & `ai-service/agent.py`:**
  - `_signature()` skips overrides on explicit `INFO`/`DEBUG` recovery/passing-test logs (`realistic_override`: **33/36 → 36/36**).
  - `agent.py` frames untrusted tool observations with `<<<BEGIN_DATA>>>`/`<<<END_DATA>>>` + 4000-char cap; restricts `_extract_action_proposals` to structured `get_incident_details`/`get_pipeline_details` observations and detects actual CI provider.
  - `analyze_error()` *(caught by `test_04`!)*: Guards `SLO_ERROR_BUDGET_BREACH` and `CAPACITY_COST_ANOMALY` against non-SLO/non-cost messages (stopped `SYSTEM_LOGS` repeated-error-logs burst from hallucinating an SLO breach!) and truncates `Reported signal` cleanly on a word boundary (`…` up to 280 chars).
  - `chat()` *(caught by strengthened unit test!)*: Filters explicit healthy/remaining-budget evidence lines so `"SLO availability healthy: 99.98% ... 98% error budget remaining"` never triggers a false `SLO_ERROR_BUDGET_BREACH`.
- **Cross-stack contract test (Prompt 1):** `tests/test_ai_feature_contract.py` (**2/2 PASS**) validates `FEATURE_MODEL_MAP` keys, 22 classes + `cat2idx` ordering in `classes.json`, `service.py` routes, Spring `AiAssistantController` routes, and `frontend/src/services/api.ts` wrappers.
- **Optional server-observed AI risk commentary (Prompt 3):**
  - `AiAssistantService.assessRisk()` gathers authorized, redacted server-side evidence (24h warning/error logs + timestamp, `openIncidents`, `activeAlerts`, `recentFailedPipelines`, explicit `gaps` + `evidenceMeta`). Returns `riskLevel: "UNKNOWN"`, `engineModel: "Offline"` when AI is unreachable.
  - `DeploymentRisk.tsx` adds opt-in `Get AI risk commentary (optional)` button preserving deterministic score/factors/calibration/approval gates untouched, canceling stale responses on scope switch (`aiSeqRef`), and displaying timestamps + gaps.

### Priority 4, 5 & 7 — Backend Reliability, Performance & Migrations — VERIFIED
- `IntegrationHealthService.java`: Replaced hardcoded Loki `"DISCONNECTED"` with bounded 2s `/ready` health probe (+ 2 unit tests).
- `RemediationService.java`: Masked `beforeState`, `afterState`, and `outcomeMessage` via `CredentialMasker.mask(...)`.
- `AgentToolExecutor.java`: Eliminated N+1 per-project open-incident query with single `GROUP BY project_id`.
- `NotificationDispatcher.java`: Added exponential backoff (`retryCount <= 1`: 2m, `>= 2`: 10m) and `MAX_RETRY_BATCH_SIZE = 100` ordered by `lastAttemptAt` (`findTop100ByStatusAndRetryCountLessThanOrderByLastAttemptAtAsc`), skipping `IN_APP` retries (+ regression test).
- `V36__performance_indexes.sql`: Added 5 indexes (`idx_notifications_user_created`, `idx_notifications_project_created`, `idx_notification_deliveries_retry`, `idx_notification_deliveries_cooldown`, `idx_logs_project_source_ts`).
- **PG15 Upgrade Verification (`V1..V35 -> V36`, disposable tmpfs PG15):**
  - Applied `V1..V35` cleanly, applied `V36` twice (idempotent).
  - Verified all 5 indexes exist and custom `alert_rules` threshold (`72`) was preserved.
  - `EXPLAIN` (`notifications` by `user_id ORDER BY created_at DESC LIMIT 20`): Before `V36` = `Seq Scan + Sort` (`cost=10.63..10.64`); After `V36` (`enable_seqscan=off` on 50-row test table) = `Index Scan using idx_notifications_user_created` (`cost=0.14..5.29`, no Sort).
- `verification/scripts/phase2_investigations.py`: **PASSED end-to-end** (`V1–V36`, Prometheus anomaly, correlation, rollback/retry, remediation approval, AWS billing import, SLO attribution, live ONNX Copilot). Updated stale print label from `V1–V35` to `V1–V36`.

## Phase 2 Feature Matrix

| Module | Status | Verification Evidence |
|---|---|---|
| Auth, Signup, Refresh Rotation, Session Expiry | Verified | `test_01` E2E + `AuthPage.test.tsx` + backend auth tests |
| RBAC Dashboards & Admin Drift Controls | Verified | `test_02` E2E + `AdminDashboard.test.tsx` + `SecuritySettings` fix |
| Projects, Switching & Multi-Tenant Isolation | Verified | `test_03` E2E (`403` + UI) + `ProjectProvider` race fix |
| Webhook Ingest, Secret Encryption & Masking | Verified | `seeded` E2E (`auth_config` encrypted, mock key masked) + `WebhookAlertDeliveryIntegrationTest` |
| Notification Center & Cross-Tool AI Rescue | Verified | `test_04` E2E + `NotificationCenter.test.tsx` (27 tests) + `ErrorNotificationAiServiceTest` |
| Incident Investigations & Evidence Timeline | Verified | `test_05` E2E + `phase2_investigations.py` + `IncidentManagement.test.tsx` |
| Guided Remediation Approval Controls | Verified (dry-gated) | `test_05` E2E (`400`/`403`/checkbox gate) + `RemediationServiceTest` (no live infra exec) |
| Deployment Risk, Calibration & Optional AI Commentary | Verified | `test_06` E2E + `DeploymentRisk.test.tsx` + `AiAssistantServiceTest` |
| Prometheus Anomaly Detection & Forecasts | Verified | `test_06` E2E + `phase2_investigations.py` (seeded OpenMetrics) |
| Persistent SLO Objectives & Breach Attribution | Verified | `test_06` E2E + `SloServiceTest` + `SourceReliability` race fix |
| Capacity Planning & AWS Billing Import | Verified (mock/manual import) | `test_06` E2E (`$88.50`) + `phase2_investigations.py`; live AWS Cost Explorer externally blocked |
| Sovereign AI Copilot, Specs, Outage & Recovery | Verified | `test_07` E2E + `test_ai_service.py` (26) + `test_ai_feature_contract.py` (2) |
| Kubernetes / Docker / CI/CD Provider Monitoring | Verified (unit/mocked) | Connector & webhook contract tests; live external K8s/Docker daemon externally blocked |
| Blackbox Probes & Synthetic Monitoring | Verified (UI/unit/mocked) | `BlackboxMonitoring.test.tsx` + SLO probe eval E2E |
| Responsive UI (320–1920px) & Light/Dark Themes | Verified | `23 × 6 = 138` viewport checks (`0` overflow) + screenshot audit |
| Live Ollama SLM Enhancement | Externally blocked | Graceful deterministic/ONNX fallback verified (`OLLAMA_BASE_URL=''` + `ai-service` outage E2E) |

## Notification Center Provider Reliability Matrix

| Provider / Source | Mapping & Tab | Dedupe / Grouping | AI Enrichment / Fallback | Verification |
|---|---|---|---|---|
| `SYSTEM_LOGS` (Webhook bursts) | Logs & Alerts → `/incidents` or `/logs` | Incident-grouped, `alert-{id}` dedupe | Verified no false SLO breach | E2E `test_04` + `WebhookAlertDeliveryIntegrationTest` |
| `BLACKBOX` (Probe / SLO breaches) | Probes → `/blackbox` | 15m suppression per SLO+type | Word-boundary signal truncation | E2E `test_04`/`test_06` + `SloServiceTest` |
| `PROMETHEUS` / `ANOMALY` | Metrics → `/operations?project=` | Correlation queue + `idx_notification_deliveries_retry` | Bounded fallback + retry | E2E `test_06` + `phase2_investigations.py` |
| `DEPLOYMENT` | Deployments → `/deployments` | Linked to deployment/incident | Rollback/startup guide | E2E `seeded` + `NotificationCenter.test.tsx` |
| `KUBERNETES` | Kubernetes → `/kubernetes` | Scoped per pod/incident | CrashLoop/OOM guidance | `KubernetesPodHealthMonitorTest` + `ErrorNotificationAiServiceTest` |
| `DOCKER` | Docker → `/docker` | Scoped per container/host | Exit/port conflict guidance | `ErrorNotificationAiServiceTest` + `NotificationCenter.test.tsx` |
| `GITHUB_ACTIONS` / `GITLAB_CI` / `JENKINS` | CI/CD & Git → `/github` or `/pipelines/{id}` | Scoped per run, exact provider preserved | `analyze_pipeline` + CI taxonomy | `SourceWebhookTest` + `Pipelines.tsx` + `NotificationCenter.test.tsx` |
| External Channels (`EMAIL`/`SLACK`/`TEAMS`/`WEBHOOK`) | Outbound delivery | Cooldown + backoff (2m/10m) + batch cap `100` | HMAC-SHA256 webhook signature | `NotificationChannelsTest` + `QueuedAlertNotificationTest` |

- `ErrorNotificationAiService.java`: Added a 30s AI-failure cooldown backoff (`aiBackoffUntilMs`) so outages fail fast to deterministic fallback instead of holding `AlertCorrelationQueue` DB transactions for up to 3s per alert (+ loopback HTTP regression test in `ErrorNotificationAiServiceTest.java`).
- `MetricsIngestController.java` & `BlackboxService.java`: Replaced `e.printStackTrace()` with structured SLF4J `log.warn(...)`.
- `AgentToolExecutor.java` & `AiAssistantService.java`: Replaced hardcoded `"workload-pod"` / `"latest-run"` proposal targets with project-scoped observed `affected_service` / `pipeline_run_id` values (omitting runbook/proposal when no real target is recorded).

### Second Autonomous Hardening Pass (Memory Bounds, Timeouts, SSE Lifecycle & AI Fault Injection) — VERIFIED
- **`HttpClients.java` (`shared-lib`) + 10 outbound `RestTemplate` clients:** Replaced all unbounded `new RestTemplate()` instances (`DiscordNotificationChannel`, `MicrosoftTeamsNotificationChannel`, `SlackNotificationChannel`, `WebhookNotificationChannel`, `PagerDutyNotificationChannel`, `CiCdService`, `GitHubIntegrationAdapter`, `VercelIntegrationAdapter`, `BlackboxService`, `GithubSyncService`) with bounded connect/read timeouts (`5s`/`10s`; `6s`/`6s` on Blackbox) so unresponsive external endpoints cannot stall request or scheduler threads. Verified with stalled loopback `ServerSocket` test (`HttpClientsTest`).
- **Unbounded thread pool & lifecycle (`CiCdService.java`):** Replaced `Executors.newCachedThreadPool()` with a bounded `4`-thread daemon pool and `@PreDestroy` `shutdownNow()`.
- **Unbounded map / Micrometer cardinality / buffer growth fixes:**
  - `MetricsIngestController.java`: Added `MAX_SERIES = 500` cap and `sanitizeService()` (`[a-zA-Z0-9._-]`, max `64` chars) + `MetricsIngestControllerTest`.
  - `BlackboxService.java`: Added expired cooldown pruning (`PRUNE_THRESHOLD = 128`) and `MAX_COOLDOWN_ENTRIES = 2000` cap on `lastFailureNoticeAt`.
  - `DockerSourceStatusService.java`: Pruned stale entries from `lastWrite` inside `sweepStale()` + `DockerSourceStatusServiceTest`.
  - `KubernetesPodHealthMonitor.java`: Pruned stale `observedFailures` entries older than `2 × dedupCooldownMinutes` on each scan.
  - `PodLogBufferManager.java`: Added bounded `maxPods` cap (`500` default, FIFO eviction + cleanup in `removePod`/`clearAll`) + `PodLogBufferManagerTest`.
- **SSE & polling lifecycle:**
  - `KubernetesLogStreamer.java`: Called `removeSubscription(key, sub)` on send/heartbeat failure instead of raw `subs.remove(sub)` so dead keys never accumulate in `sseSubscriptions`.
  - `LogController.java`: Clamped `tail` query parameter to `[0, 5000]`.
  - `SidebarLayout.tsx`: Paused 20s `/notifications` polling when `document.hidden` or already viewing `/notifications`.
  - `DeploymentDetail.tsx`: Paused 10s in-progress poll when `document.hidden`.
- **Null-safety & AI fault-injection tests:**
  - `ResourceService.java`: Used `Objects.equals(...)` when matching `providerResourceId`.
  - `ai-service/service.py`: Capped `DriftCheckRequest.samples` at `max_length=500`.
  - `ai-service/test_ai_service.py`: Added `TestOllamaOutageAndMalformedResponses` covering Ollama timeout, HTTP 503, malformed JSON, hallucinated unregistered tool rejection (`execute_shell`), duplicate tool-call loop guard with malformed stringified args, oversized drift batch (`422`), and offline classifier safety.
- **Security scans verified clean:** Confirmed zero `dangerouslySetInnerHTML`/`innerHTML`/`eval(` sinks in `frontend/src`, all `target="_blank"` links carry `rel="noopener noreferrer"`/`rel="noreferrer"`, `/api/v1/ingest/metrics/**` is guarded by `IngestTokenFilter.AUTHORITY`, and `ResourceController`/`CommitLogController` enforce `ProjectScope`.

## Latest Verified Test Totals

- **Backend Maven (`./mvnw -B --no-transfer-progress -pl core-service,observability-service,log-watcher-service -am package`):** **735 passed, 0 failed, 0 errors, 0 skipped** (`shared-lib`: 283, `core-service`: 223, `observability-service`: 207, `log-watcher-service`: 22; `ResourceServiceTest` re-run after null-safe tweak).
- **Frontend:** `oxlint` 0 warnings/0 errors (184 files), Vitest **40 files / 293 passed**, `tsc -b && vite build` PASS (3150 modules, `1.80s`).
- **AI Service (`OLLAMA_BASE_URL='' .venv/bin/pytest -q test_ai_service.py`):** **30 passed**, 2 warnings (PyTorch nested_tensor + pytest-asyncio loop scope).
- **Root Suite:**
  - `tests/test_phase2_e2e.py` (run against rebuilt jars + frontend dist + capped `ai-service`): **8 passed in `104.86s`**
  - `tests/test_ai_feature_contract.py`: **2 passed**
  - `tests/test_stop.sh`: **5 passed**
  - Legacy Selenium (`test_login.py`, `test_dashboard.py`, `test_monitoring.py`): **3 skipped** (`selenium` not installed — NOT reported as passed)
- **Acceptance & Infra:**
  - `verification/scripts/phase2_investigations.py`: **PASS** (`V1–V36`, print label updated)
  - Disposable PG15 `V1..V35 -> V36` upgrade + idempotency + index `EXPLAIN`: **PASS**
  - `docker compose config --quiet`: **PASS**
  - 23-route × 6-width responsive audit (`320–1920px`): **138/138 PASS, 0 overflow**
  - Zero leftover `opspilot-e2e-*` or `opspilot-v36-check-*` Docker containers.

## External Blockers
- Live external Kubernetes cluster, live Docker daemon remediation, live AWS Cost Explorer IAM credentials, live Ollama daemon in Compose, and 7-day production Prometheus/risk-check calibration.

## 2026-12-28 Checkpoint — Part A Delivery Reliability Fixes & Task 4A Reproducible AI Contracts

- **Part A (Task 3 corrections) — VERIFIED:**
  - `NotificationDeliveryClaimRepository.java` & `NotificationDispatcher.java`: Switched default retry sweeping to just-in-time single-row claiming (`DEFAULT_CLAIM_CHUNK_SIZE = 1`, total sweep bounded at `100`) so unsent queued rows never lose retry budget on worker stalls/crashes. Added atomic pre-dispatch `prepareForExternalDispatch(...)` (`UPDATE ... FROM notification_policies ... RETURNING`, checking `status = 'RETRYING'`, `claim_token`, unexpired `lease_expires_at > now`, `enabled = TRUE`, channel membership, and unchanged `project_id`, renewing the bounded 2-minute lease and returning fresh policy config) plus fenced `cancelIfStillOwned(...)` and `status = 'RETRYING'` guard on `finalizeClaimedDelivery(...)`.
  - `NotificationRetryReliabilityPostgresTest.java`: Isolated every test, V38→V39 upgrade, and 50,000-row benchmark + `DROP INDEX`/`CREATE INDEX` comparison inside uniquely generated schemas unconditionally dropped in `finally` / `@AfterAll` (verified cleanup even on `AssertionError` and zero impact on an unrelated sentinel schema). Added permanent regressions for stale-worker reclaim/expiry and mid-batch policy disable/delete/channel-remove/project-change/config-update.
  - Updated `docs/NOTIFICATION_DELIVERY_RELIABILITY.md` with exact at-least-once semantics (no universal exactly-once claim) and new PG15 measurements (`291` vs `728` buffer hits, −60.0%; `5.873 ms` vs `10.315 ms` low-load / `20.870 ms` vs `18.965 ms` loaded; sweeps `[27, 26, 25] ms`).
- **Part B (Task 4A — Reproducible AI Contracts & CI) — VERIFIED:**
  - Reproduced original clean-checkout failure in temporary tracked-file copy without `ai-service/models/`: `1 failed, 1 passed` (`FileNotFoundError` at `tests/test_ai_feature_contract.py:89`).
  - Added canonical version-controlled taxonomy `ai-service/contracts/aiops_taxonomy.json` (22 unique classes, exact ordering, `cat2idx`, outside ignored `ai-service/models/`).
  - Extracted stdlib-only validator `tests/ai_contract.py` with independent canonical expectations.
  - Split tests into source-only `tests/test_ai_feature_contract.py` (`9` tests including negative regressions for swapped indices, missing class, duplicate label, unknown class, removed Python route, changed Spring endpoint/method, inconsistent frontend wrapper, and missing artifact diagnostics) and explicit model-backed `tests/test_ai_model_contract.py` (`1` test; fails explicitly when artifacts are absent — never skips silently).
  - Added lightweight `ai-contracts` job to `.github/workflows/ci.yml` and `ai-contracts-ci` (required by `deploy-to-host.needs`) to `.github/workflows/ci-cd.yml`; validated both YAML files locally without triggering Actions or modifying deployment logic (Task 4B untouched).
  - Updated `tests/README.md` and `docs/AI_FEATURE_MAP.md`.
- **Verified Counts (2026-12-28):**
  - Maven `package` (default H2): `shared-lib` `285/0/0`, `core-service` `236/0/4` skipped (PG15), `observability-service` `222/0/5` skipped (PG15/bench), `log-watcher-service` `22/0/0`.
  - Disposable PG15: `NotificationRetryReliabilityPostgresTest` `4/0/0`, `NotificationReadStatePostgresTest` `4/0/0` (zero leftover `opspilot_%` schemas; disposable container stopped/removed).
  - Frontend: `oxlint` `0` errors / `0` warnings (`189` files), Vitest `42/42` files / `333/333` passed (`24.55s`), `tsc -b && vite build` PASS (`980ms`).
  - AI contracts (local): `tests/test_ai_feature_contract.py` `9/9` passed, `tests/test_ai_model_contract.py` `1/1` passed.
  - AI contracts (clean temp copy without `ai-service/models/`): source-only `9/9` passed (exit `0`), model-backed `0/1` failed explicitly with missing-directory diagnostic (exit `1`).
  - AI service (`OLLAMA_BASE_URL=''`): `30/30` passed (`2` warnings).
  - Isolated Phase 2 browser E2E (`tests/test_phase2_e2e.py`): `8/8` passed (`100.13s`).

## Next Steps (When External Dependencies Are Available or Next Pass)
1. Task 4B: tighten release health checks and full-range changed-service detection in `.github/workflows/ci-cd.yml`.
2. Re-run `tests/test_phase2_e2e.py` whenever Phase 2 modules change; install `selenium` only if legacy suites are still needed.
3. Execute live adapter validation once external Kubernetes, Docker remediation, AWS Cost Explorer, or Ollama endpoints are provisioned.
4. Run 7-day production calibration against real Prometheus traffic and pre-deploy risk checks before claiming production accuracy on the 22-class model.
