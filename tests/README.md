# OpsPilot End-to-End Automated Test Suite

## Phase 2 W3C WebDriver Suite (Recommended)

`tests/test_phase2_e2e.py` drives headless Chromium directly over `/usr/bin/chromedriver` using the zero-dependency W3C WebDriver client in `tests/webdriver_client.py`. By default it spins up a **disposable, isolated 9-service Docker Compose stack** (`tmpfs` DB/Loki/Prometheus, random credentials, dynamic loopback port, seeded OpenMetrics telemetry) and tears everything down automatically on exit without touching existing host containers or volumes.

### Prerequisites
- Docker Engine (with local images built or pulled)
- Built backend jars (`cd backend && ./mvnw -B -pl core-service,observability-service,log-watcher-service -am package -DskipTests`)
- Built frontend bundle (`cd frontend && npm run build`)
- `/usr/bin/chromium` and `/usr/bin/chromedriver`
- `ai-service/.venv/bin/pytest`

### Run Command

From the repository root:

```bash
ai-service/.venv/bin/pytest tests/test_phase2_e2e.py
```

Set `OPSPILOT_E2E_BUILD=1` to automatically rebuild the backend jars before launching the isolated stack. Set `HEADLESS=false` to observe the browser interactively. Failure screenshots and theme evidence screenshots are saved to `test-results/screenshots/`.

### Coverage
- Unauthenticated redirect, signup, login, and expired-session redirect
- Role-based dashboard access (`Admin` drift controls vs `Developer` redirects)
- Project switching (`ProjectSwitcher`) and cross-tenant isolation (`403` + empty UI)
- Webhook ingestion, secret masking, incident correlation, and `SYSTEM_LOGS` delivery
- Notification Center filtering, grouping, search, and AI Rescue refresh preserving `SYSTEM_LOGS`
- Investigation evidence refresh and Guided Remediation approval gate (zero real executions)
- Live Operations Deployment Risk checks, Prometheus anomaly detection, SLO probe breach attribution, and AWS cost import
- Copilot model specs, scoped SLO evidence, live `ai-service` outage fallback, and recovery
- Light/dark theme persistence and mobile responsiveness (`390x844` and `320x740`)

## AI Feature Contract Test

`tests/test_ai_feature_contract.py` verifies without Docker that `FEATURE_MODEL_MAP` in `ai-service/engine.py` matches `ai-service/models/classes.json` (22 classes + `cat2idx` ordering), `ai-service/service.py` routes, Spring `AiAssistantController.java` endpoints, and `frontend/src/services/api.ts` wrappers:

```bash
ai-service/.venv/bin/pytest tests/test_ai_feature_contract.py
```

## Legacy Selenium Suite

`test_login.py`, `test_dashboard.py`, and `test_monitoring.py` require `selenium` and target an already-running instance via `OPSPILOT_BASE_URL` (default `http://localhost:5173`). They are automatically skipped when `selenium` is not installed.
