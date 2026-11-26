# Security Policy

## Supported Versions

Security updates and patches are applied to the active `main` branch of OpsPilot across all core platform components:

| Component | Path | Status |
|---|---|---|
| Backend Microservices (`core-service`, `observability-service`, `log-watcher-service`, `shared-lib`) | [`backend/`](backend/) | :white_check_mark: Supported (`main`) |
| Sovereign AI Service | [`ai-service/`](ai-service/) | :white_check_mark: Supported (`main`) |
| Web Frontend | [`frontend/`](frontend/) | :white_check_mark: Supported (`main`) |
| Node.js SDK (`opspilot-logger`) | [`sdks/opspilot-node/`](sdks/opspilot-node/) | :white_check_mark: Supported (`main`) |
| Deployment Manifests (`docker-compose.yml`, Kubernetes) | [`k8s/`](k8s/), [`docker-compose.yml`](docker-compose.yml) | :white_check_mark: Supported (`main`) |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

If you discover a security issue in OpsPilot, please report it privately via GitHub Security Advisories:

- **GitHub Security Advisories:** [https://github.com/jestin-16/OpsPilot/security/advisories/new](https://github.com/jestin-16/OpsPilot/security/advisories/new)

### What to Include in Your Report

To help us reproduce, triage, and resolve the issue quickly, please include:

1. **Affected component(s)** (e.g., `core-service`, `observability-service`, `log-watcher-service`, `ai-service`, `frontend`, `sdks/opspilot-node`, or deployment config).
2. **Vulnerability type and impact** (e.g., auth bypass, cross-tenant data access, secret exposure, SSRF, XSS, RCE, injection).
3. **Step-by-step reproduction instructions**, proof-of-concept request/payload, or affected file paths and line numbers.
4. **Environment details** (Docker Compose, Kubernetes, or local dev configuration) and any non-default flags required to trigger the issue.

### Disclosure & Response Process

- **Acknowledgment:** We aim to acknowledge receipt of private vulnerability reports within **72 hours**.
- **Triage & Remediation:** We will investigate the report, validate impact, and work on a fix in a private branch before publishing a security advisory and patch.
- **Coordinated Disclosure:** Please allow reasonable time to remediate the issue before disclosing details publicly.

---

## Security Architecture & Controls

OpsPilot is designed around defense-in-depth for multi-tenant observability and DevOps integrations (see [`docs/CREDENTIAL_SECURITY.md`](docs/CREDENTIAL_SECURITY.md) for additional credential-handling details):

- **Authentication & Session Security:** Stateless JWT authentication (`JWT_SECRET`), optional Google OAuth SSO, BCrypt password hashing (`BCryptPasswordEncoder` strength 12), and `Secure` cookie controls (`AUTH_COOKIE_SECURE`).
- **Authorization & Tenant Isolation:** Method-level Role-Based Access Control (`Admin`, `Developer`, `DevOps`) and project-scoped access checks (`ProjectScope`) separating project workspaces, logs, integrations, and incidents.
- **Encryption at Rest & Secret Redaction:** Integration secrets and CI/CD tokens are encrypted at rest with AES-256-GCM (`OPSPILOT_ENCRYPTION_KEY`), excluded from REST response DTOs, and scrubbed from logs using `CredentialMasker`.
- **Ingest & Webhook Protection:** Scoped ingest bearer tokens (`IngestTokenService`), webhook signature/token validation (`WebhookSignature`, `GITHUB_WEBHOOK_SECRET`, `JENKINS_WEBHOOK_SECRET`), request rate limiting (`RateLimitingFilter`), and payload size caps (`INGEST_MAX_BODY_BYTES`).
- **Sovereign On-Premise AI Inference:** The [`ai-service/`](ai-service/) runs local ONNX INT8 inference so logs, stack traces, and diagnostic queries are not sent to external third-party LLM APIs.

---

## Deployment Hardening Checklist

When deploying OpsPilot outside local development, verify the following settings from [`.env.example`](.env.example):

- Generate unique, cryptographically random secrets for `JWT_SECRET` (at least 32 bytes, e.g., `openssl rand -base64 48`) and `OPSPILOT_ENCRYPTION_KEY` (e.g., `openssl rand -base64 32`). Never commit `.env` files or rotate `OPSPILOT_ENCRYPTION_KEY` without re-encrypting stored secrets.
- Keep `DEMO_USERS_ENABLED=false` on any shared, staging, or production environment so seeded demo accounts are disabled.
- Keep `AUTH_COOKIE_SECURE=true` behind HTTPS/TLS termination (such as Cloudflare Tunnel or an HTTPS reverse proxy).
- Set `GITHUB_WEBHOOK_SECRET` and `JENKINS_WEBHOOK_SECRET` if global webhook endpoints are enabled, and configure a strong `GRAFANA_ADMIN_PASSWORD` when running the monitoring profile.
- Restrict access to Docker Engine TCP sockets, Kubernetes cluster credentials, and internal service ports (`8082`, `8083`, `8084`, `8086`, `5432`, `3100`, `9090`) to trusted internal networks.

---

## Out of Scope

The following are generally considered out of scope for vulnerability reports unless accompanied by a concrete, reproducible exploit against OpsPilot itself:

- Findings reproducible only when `DEMO_USERS_ENABLED=true`, `AUTH_COOKIE_SECURE=false`, or placeholder/weak secrets are configured in local development.
- Denial-of-service attacks relying solely on volumetric network flooding without an application-level amplification flaw.
- Missing optional security headers on local development servers (`localhost`) not present behind the production edge proxy.
