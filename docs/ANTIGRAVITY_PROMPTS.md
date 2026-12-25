# Antigravity prompts for OpsPilot

Use one block per task. Start in the repository root. Each block specifies a change and a way to check it. The [feature map](AI_FEATURE_MAP.md) explains the current integration boundaries.

## 1. Prove feature coverage across the stack

```text
Read docs/AI_FEATURE_MAP.md and inspect the current worktree before editing. Preserve unrelated changes. Trace FEATURE_MODEL_MAP in ai-service/engine.py through service.py, AiAssistantController, AiAssistantService, AgentToolExecutor, frontend/src/services/api.ts and the actual page components. For each key, record the user action, authorized scope, evidence source, inference or deterministic rule, UI output and unavailable state. Check the actual Spring routes separately from internal Python routes. Add a contract test that detects missing keys, invalid class names, stale endpoints and mismatched array ordering. Exercise the model details panel with a complete registry, an empty registry and a failed request. Show which providers are configured separately from model capability. Keep sign-in, credentials and access decisions outside inference. Run affected Python, Java and frontend suites. Return a coverage table with paths, tests and remaining gaps.
```

## 2. Evaluate model quality and runtime parity

```text
Inspect ai-service/model_def.py, dataset_generator.py, train_optimal_model.py, export_onnx.py, engine.py and the saved evaluation reports. Build a reproducible evaluation in a separate output directory using fixed seeds. Check duplicate templates, service IDs and time overlap across train, calibration and test partitions. Evaluate PyTorch, ONNX FP32 and ONNX INT8 on identical samples with and without signature overrides. Report class support, per-class precision and recall, macro F1, calibration error, normal-log false positives, abstentions, p50 and p95 latency for batch sizes 1 and 100. Include successful and failed TLS, Hikari initialization and exhaustion, CI timeouts, Node rejections, OOM events and benign recovery messages. Preserve existing model artifacts and any user dataset edits. Add failing-case fixtures, implement the smallest evidence-backed correction and rerun. Distinguish generated examples from held-out production observations. Report uncertainty where samples are sparse.
```

## 3. Connect optional AI evidence to release reviews

```text
Trace frontend/src/components/DeploymentRisk.tsx and the GET /projects/{project}/deployments/risk contract. Preserve the existing score, factors, calibration and saved check history. Add a clearly labeled optional AI explanation for the same project, environment, service and time window. Retrieve authorized evidence server-side, redact logs and use /api/v1/ai/assess-risk only with observed values. Show evidence timestamps, gaps and the reasons for each signal. Never treat absent metrics as observed zero or a heuristic score as a failure probability. Cancel stale responses on scope changes. Keep releases and rollback behind existing approval controls. Add tests for forbidden access, empty inputs, unavailable inference, conflicting evidence, a project switch and a successful response. Run the affected backend and frontend suites and document the new request path.
```

## 4. Improve incident answers and action safety

```text
Review ai-service/agent.py, AiAssistantService, CopilotEvidenceSupport, AgentToolExecutor, AiCopilotDrawer and IncidentInvestigations. Build a fixture matrix spanning project health, pods, Docker logs, deployments, GitHub runs, notifications, blackbox probes, Prometheus anomalies, SLOs, capacity and billing. For each answer link the dated evidence to an existing authorized route. Label hypotheses and missing data clearly. Treat log and provider text as untrusted evidence. Keep model tools read-only. Require explicit approval and fresh server-side authorization for every remediation. Prevent repeated submissions and stale proposals after changing project or clearing history. Test timeouts, malformed observations, permission changes, missing Ollama, missing classifier, and duplicate approval clicks with mocked adapters. Do not execute live infrastructure actions. Return the verified scenarios and unresolved gaps.
```

## 5. Verify the user experience end to end

```text
Start OpsPilot locally with test fixtures. Keep the current login styling, Strands artwork and theme controls. Test login and signup at 320, 390, 860, 1144 and 1440 pixels in both themes. Include keyboard focus, reduced motion, WebGL unavailable, a blocked Google script, demo autofill and form errors. Use test sessions for each workspace role to check dashboard triage, stored versus live log labels, Copilot feature details, project switches, incident links and Admin drift status. Repeat with the AI service disconnected. Check that an unavailable model cannot create a normal verdict, a fault label, a fabricated latency or a successful remediation. Capture screenshots with fixture data only. Fix reproduced regressions and add tests. Run the commands in docs/AI_FEATURE_MAP.md. Report the actual browser and model runtimes, test counts, skipped checks and changed files. Leave publishing and deployment to the user.
```
