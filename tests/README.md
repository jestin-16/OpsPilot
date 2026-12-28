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

## AI Contract Tests (Two Explicit Verification Levels)

The version-controlled canonical 22-class taxonomy lives at `ai-service/contracts/aiops_taxonomy.json` (outside the Git-ignored `ai-service/models/` directory). Validation helpers live in `tests/ai_contract.py` (Python standard library only).

### 1. Source-Only Contract Verification (Fresh Checkout & CI)

`tests/test_ai_feature_contract.py` passes on a fresh checkout with **only Python 3 and `pytest`** — no trained model weights, ONNX artifacts, PyTorch, Ollama, Docker, or credentials are required. It validates:
- Canonical 22 unique labels, exact ordering, and `cat2idx` correspondence in `ai-service/contracts/aiops_taxonomy.json`
- `FEATURE_MODEL_MAP` keys, class references, and bidirectional route coverage against `ai-service/service.py`
- Public route and HTTP method parity with Spring `AiAssistantController.java` (keeping internal-only endpoints off browser wrappers)
- Frontend `frontend/src/services/api.ts` AI wrapper paths and HTTP methods
- Negative mutation regressions (swapped indices, missing class, duplicate label, unknown class reference, removed Python endpoint, changed Spring endpoint/method, inconsistent frontend wrapper, and missing artifact diagnostics)

```bash
python3 -m pytest -q tests/test_ai_feature_contract.py
# Or using the local AI virtualenv:
ai-service/.venv/bin/python -m pytest -q tests/test_ai_feature_contract.py
```

Both `.github/workflows/ci.yml` (`ai-contracts`) and `.github/workflows/ci-cd.yml` (`ai-contracts-ci`) execute this check on every PR/push, and `deploy-to-host` requires it alongside `backend-ci` and `frontend-ci`.

### 2. Model-Backed Verification (Provisioned Artifacts Required)

`tests/test_ai_model_contract.py` verifies that locally provisioned artifacts under `ai-service/models/` (`classes.json`, `tokenizer.json`, `calibration.json`, `opspilot_aiops_champion.pt`, `opspilot_aiops_champion.onnx`, `opspilot_aiops_champion_int8.onnx`, and `evaluation_report.json` when present) exist, are non-empty, and match `ai-service/contracts/aiops_taxonomy.json`. Missing artifacts **fail explicitly** instead of skipping, so absent models can never appear as passed.

```bash
ai-service/.venv/bin/python -m pytest -q tests/test_ai_model_contract.py
# Full AI service inference tests with Ollama disabled:
(cd ai-service && OLLAMA_BASE_URL='' .venv/bin/python -m pytest -q test_ai_service.py)
```

### Limitations
- Source-only contract tests validate static schema, ordering, and cross-stack routing consistency; they do not evaluate model weights, accuracy, or live inference latency.
- Model-backed contract tests confirm artifact presence and taxonomy alignment; they do not replace held-out or production evaluation.

## Legacy Selenium Suite

`test_login.py`, `test_dashboard.py`, and `test_monitoring.py` require `selenium` and target an already-running instance via `OPSPILOT_BASE_URL` (default `http://localhost:5173`). They are automatically skipped when `selenium` is not installed.
