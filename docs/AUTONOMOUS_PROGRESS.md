# OpsPilot Phase 2 Autonomous Execution Progress

- **Session started:** `2026-12-24T11:01:56+05:30`
- **Goal execution started:** `2026-12-24T11:29:18+05:30`
- **Last updated:** `2026-12-24T11:53:05+05:30`
- **Status:** Priorities 1, 2, 3, and 4 completed and verified locally (uncommitted working tree; zero impact on existing host containers).

## Priority 1 — Completed & Verified (All 7 Issues)

1. **GitLab & Jenkins identity preserved during AI re-analysis:** `ErrorNotificationAiService.canonicalToolName` keeps `GITLAB`, `GITLAB_CI`, and `JENKINS` distinct (mapping `gitlab`→`GITLAB`, `gitlab_ci`→`GITLAB_CI`, `jenkins`→`JENKINS`) with provider-specific default titles. Matches existing `ai-service/engine.py` and `NotificationCenter.tsx` `/pipelines/{runId}` routing.
2. **`NotificationPolicy.minimumSeverity` enforcement:** Added `NotificationDispatcher.meetsMinimumSeverity` + `severityRank` (`TRACE/DEBUG/INFO=1`, `LOW=2`, `WARN/WARNING/MEDIUM=3`, `ERROR/HIGH=4`, `CRITICAL/FATAL/SEVERE=5`), fail-open for null/blank/unknown values, applied to both alerts and incidents.
3. **Resolved alert ordering by `resolvedAt`:** `AlertRepository.findMatchingAlerts` orders `RESOLVED` by `COALESCE(a.resolvedAt, a.createdAt) DESC, a.id DESC`; `AlertEvaluator` scans all returned resolved alerts for active cooldown.
4. **Oversized legacy notification handling:** Added surrogate-pair-safe `ErrorNotificationAiService.truncateColumn` (`1024` msg, `512` title, non-null fallback) called in both `InAppNotificationChannel` and `ErrorNotificationAiService`.
5. **Exact webhook metadata JSON matching:** Added keyset-paginated `LogRepository.findSevereMetadataBatchAfter` (500/page) + strict Jackson `METADATA_READER` matching in `LogMetricAlertEvaluator` (handles compact, pretty-printed, tab/newline whitespace, integer & string `logSourceId`, Unicode-escaped keys; rejects prefixes, floats, booleans, nested strings, malformed/trailing JSON; reports `N+` when bounded early).
6. **Prevent AI deterministic fallback false positives from source names:** Added `ErrorNotificationAiService.stripNamedIdentifiers` removing `for source '...'`, `(webhook:N)`, `projectName`, and `resourceName` from keyword match text.
7. **Updated `verification/scripts/phase2_investigations.py`:** Validates Flyway `V1`–`V35` (35/35), `V35` calibrated defaults (`HIGH_CPU=85`, `HIGH_MEMORY=536870912`), and 22-class ONNX `ai-service` (`classes == 22`). **PASS.**

## Priority 2 — Isolated Disposable Docker Compose Verification (PASS)

- Created ephemeral Compose config & harness in session scratch (`isolated_compose.yml`, `verify_isolated_compose.py`, project `opspilot-p2-iso`, zero `container_name`, `tmpfs` DB & Loki, dynamic loopback port, temp credentials, read-only mounts of fresh jars / `frontend/dist` / `ai-service` code/models/data).
- **Upgraded DB `V34 -> V35`:** Verified customized `HIGH_CPU=72` preserved while untouched `HIGH_MEMORY=1` updated to `536870912`.
- **Fresh 9-service Compose stack** (`postgres`, `prometheus`, `loki`, `blackbox`, `ai-service`, `core-service`, `observability-service`, `log-watcher-service`, `frontend` Nginx gateway):
  - All 9 services healthy; `V1`–`V35` (35/35) applied; `HIGH_CPU=85`, `HIGH_MEMORY=536870912`.
  - `/api/v1/auth/me` returns `404` (after Priority 4 `GlobalExceptionHandler` fix).
  - `/api/v1/ai/health` reports `ready=true`, `classes=22`, `ollama_ready=false`, `agent_mode=HybridAgent (ONNX-INT8)`.
  - Blackbox `HTTP/2.0` fix verified (`blackbox.yml`: zero `Invalid HTTP version number` errors).
  - Webhook ingest auth (`401` on bad secret) → burst (rapid `capacity=2` returned `[200, 200, 200, 200]`) → secret masking → incident correlation → `SYSTEM_LOGS` notification → AI Rescue refresh preserving `SYSTEM_LOGS` → outsider `403`.
  - Auto investigation, Guided Remediation approval guards (`400` unapproved, `403` outsider), Deployment Risk check, SLO probe breach attribution, and Capacity/Cost billing import all passed via Nginx gateway.
  - AI service outage (`stop ai-service`): `ready=false`, Copilot and AI Rescue degrade gracefully without 500s; recovery (`start ai-service`) restores `ready=true` and live 22-class classification.
- Stack torn down cleanly (`down -v --remove-orphans`); pre-existing host `opspilot-*` containers left completely untouched.

## Priority 3 — Automated Headless Chromium E2E Tests (PASS — 8/8)

- Executed via direct W3C WebDriver HTTP protocol against `/usr/bin/chromium` + `/usr/bin/chromedriver` and the live isolated 9-service Compose gateway (`scratch/e2e_chromium_phase2.py`):
  - `E2E-1`: Unauthenticated `/notifications` redirects to `/login`; owner login succeeds.
  - `E2E-2`: Notification Center filtering (`Logs & Alerts`, `Probes`), `Grouped by incident` toggle, and search verified.
  - `E2E-3`: `Refresh AI Rescue` renders root cause & rescue plan while preserving `SYSTEM_LOGS`.
  - `E2E-4`: `Open Guided Remediation →` deep link navigates with exact project/incident, `Execute approved rescue` stays disabled without explicit checkbox approval (toggled to verify enablement, unchecked without executing), investigation evidence present.
  - `E2E-5`: Live Operations panels render Deployment Risk, `Iso Probe SLO`, and `$88.50` `AmazonEC2` cost entry.
  - `E2E-6`: Copilot returns grounded `Iso Probe SLO` answer and degrades gracefully during live `ai-service` outage.
  - `E2E-7`: Mobile `390x844` layout has mobile nav trigger and `overflow=0px` on `/notifications`.
  - `E2E-8`: Outsider session sees zero owner notifications and zero owner incident data.

## Priority 4 — Comprehensive Engineering Audit & Fixes (All Confirmed Bugs Fixed)

1. **`GlobalExceptionHandler.java`:** Added `@ExceptionHandler(NoResourceFoundException.class)` returning HTTP `404` instead of `500` (reproduced live on `/api/v1/auth/me`).
2. **`GenericPollingScheduler.java`:** Added `PublicUrls.requirePublic(...)` SSRF guard, `SimpleClientHttpRequestFactory` timeouts (5s connect / 10s read), `CredentialMasker.mask(...)`, `sourceType="POLL"`, null-project/blank-URL guards, and safe class-name error logging.
3. **`LogSourceController.java`:** Scoped `GET /log-sources/{sourceId}/status` to `source.getProject().getId()` via `LogRepository.findFirstByProject_IdAndSourceServiceOrderByTimestampDesc` (preventing cross-project `lastEventAt` leaks), returned `ResourceNotFoundException` (`404`) instead of `RuntimeException` (`500`), and validated `POLL` URLs with `PublicUrls.requirePublic(...)` on create/update.
4. **`NotificationDispatcher.java`:** Skipped `IN_APP` rows in `retryFailedDeliveries()` because retrying with `context=null` creates duplicate unscoped alerts (`AlertCorrelationQueue` handles durable transactional retry with full scoped context).
5. **`SchedulingConfig.java`:** Configured a 3-thread `ThreadPoolTaskScheduler` (`opspilot-core-sched-`) in `core-service` so slow K8s/Blackbox calls never block notification retries.
6. **`blackbox.yml`:** Changed `"HTTP/2"` → `"HTTP/2.0"` so modern HTTP/2 endpoints are not falsely rejected by Blackbox Exporter.
7. **`docker-compose.yml`:** Changed hardcoded `PROMETHEUS_URL=http://prometheus:9090` in `observability-service` to `PROMETHEUS_URL=${PROMETHEUS_URL:-http://prometheus:9090}`.
8. **`NotificationCenter.tsx`:** Removed `[notifications.length]` polling loop dep, added monotonic sequence guard and `analyzedTimestampsRef` so stale background polls never clobber fresh `Refresh AI Rescue` output.

## Latest Verified Test Totals

- **Backend Maven (`cd backend && ./mvnw -B --no-transfer-progress test`):** **727 passed, 0 failed, 0 errors, 0 skipped**
  - `shared-lib`: `281` passed
  - `core-service`: `223` passed
  - `observability-service`: `202` passed
  - `log-watcher-service`: `21` passed
- **Frontend:** `oxlint` `0` warnings / `0` errors (184 files), `tsc -b && vite build` PASS (3150 modules), Vitest **40 files / 298 passed**
- **AI service (`OLLAMA_BASE_URL='' .venv/bin/pytest -q test_ai_service.py`):** **24 passed**, 2 warnings
- **Docker Compose config:** `docker compose config --quiet` → `COMPOSE_VALID`
- **`verification/scripts/phase2_investigations.py`:** **PASS** (PG15 V1–V35, V35 thresholds, Prometheus, 22-class ONNX AI)
- **Isolated Compose (`scratch/verify_isolated_compose.py`):** **PASS** (upgraded `V34->V35` + fresh 9-service stack + AI outage/recovery + `/api/v1/auth/me -> 404`)
- **Headless Chromium E2E (`scratch/e2e_chromium_phase2.py`):** **8/8 PASS**

## External Blockers Remaining (Out of Local Scope)

- Live external Kubernetes cluster (`KUBERNETES_ENABLED=true` pod watching & remediation execution), live Docker daemon remediation, live AWS Cost Explorer IAM credentials (`ce:GetCostAndUsage`), live Ollama runtime in Compose, and 7-day production Prometheus/risk-check calibration.
- Optional future hygiene: migrate `tests/` pytest Selenium specs to use the updated W3C WebDriver/Selenium flows once `selenium` is installed in a dedicated venv (note our Chromium W3C WebDriver script executed all 8 Phase 2 E2E scenarios directly against Chromium/Chromedriver).

## Resume / Commit Note

- All changes remain uncommitted in `/home/jestin/Projects/OpsPilot`, preserving all prior uncommitted AI, dataset, and UI work. Do not push or execute real remediation actions without explicit user request.
