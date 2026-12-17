"""
OpsPilot Sovereign AI Automated Test Suite
Validates Tokenizer, Neural Transformer, ONNX Quantization, Engine, and FastAPI Endpoints.
"""

import os
import json
import pytest
import torch
import numpy as np
from fastapi.testclient import TestClient

from model_def import LogTokenizer, OptimizedLogTransformer
from engine import OpsPilotAiEngine, DiagnosisRequest, LogItem
from service import app

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(BASE_DIR, "models")

@pytest.fixture(scope="session")
def engine():
    return OpsPilotAiEngine(models_dir=MODELS_DIR)

@pytest.fixture(scope="session")
def client():
    return TestClient(app)

class TestOpsPilotTokenizer:
    def test_special_tokens_preservation(self):
        tok = LogTokenizer(max_vocab_size=100)
        tok.fit(["sample error message", "connection timeout"])
        encoded = tok.encode("sample error", max_len=10)
        
        assert len(encoded) == 10
        assert encoded[0] == tok.word2idx["<CLS>"]
        assert encoded[-1] == tok.word2idx["<PAD>"]
        assert tok.word2idx["<SEP>"] in encoded

    def test_sanitization_rules(self):
        tok = LogTokenizer(max_vocab_size=100)
        tokens = tok._tokenize_text("Connection from 192.168.1.50:8080 at 2026-11-16T12:00:00")
        assert "<IP>" in tokens
        assert "<TIME>" in tokens

class TestOpsPilotModelArchitecture:
    def test_forward_tensor_shapes(self):
        vocab_size = 100
        num_classes = 15
        model = OptimizedLogTransformer(vocab_size=vocab_size, num_classes=num_classes)
        model.eval()
        
        dummy_input = torch.randint(0, vocab_size, (4, 64), dtype=torch.long)
        with torch.no_grad():
            logits = model(dummy_input)
            
        assert logits.shape == (4, num_classes)
        assert not torch.isnan(logits).any()

class TestEngineInference:
    def test_onnx_or_pytorch_active(self, engine):
        assert engine.is_neural_ready is True
        assert engine.engine_mode in ["ONNX-INT8", "ONNX-FP32", "PyTorch-CPU", "PyTorch-CUDA"]

    def test_inference_latency_sub_20ms(self, engine):
        import time
        t0 = time.perf_counter()
        for _ in range(50):
            _ = engine.classify_log_neural("ERROR: deadlock detected on relation 16398")
        avg_ms = ((time.perf_counter() - t0) / 50) * 1000
        assert avg_ms < 20.0, f"Average inference took too long: {avg_ms:.2f}ms"

    def test_classification_oom_sample(self, engine):
        cat, conf = engine.classify_log_neural("cgroup out of memory: Killed process 412 (java) total-vm:4218920kB")
        assert cat == "KUBERNETES_OOM_KILLED"
        assert conf > 0.70

    def test_classification_deadlock_sample(self, engine):
        cat, conf = engine.classify_log_neural("ERROR: deadlock detected - Process 8412 waits for ExclusiveLock on relation")
        assert cat == "POSTGRESQL_DEADLOCK"
        assert conf > 0.70

    def test_diagnosis_flow(self, engine):
        req = DiagnosisRequest(
            deploymentId=101,
            projectName="payment-service",
            version="v2.1.0",
            errorLogs=[
                LogItem(message="cgroup out of memory: Killed process 412 (java) total-vm:4218920kB", logLevel="ERROR")
            ]
        )
        res = engine.diagnose(req)
        assert res.correlatedDeploymentId == 101
        assert "OOM" in res.rootCause or "Memory" in res.rootCause or "cgroup" in res.rootCause
        assert len(res.suggestedRemediation) > 10
        assert "OpsPilot" in res.engineModel
        assert res.inferenceLatencyMs >= 0

class TestFastApiEndpoints:
    def test_health_endpoint(self, client):
        res = client.get("/api/v1/ai/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "UP"
        assert data["ready"] is True
        assert data["remediation_ready"] is True
        assert "OpsPilot-NeuralTransformer" in data["model"]

    def test_model_info_endpoint(self, client):
        res = client.get("/api/v1/ai/model-info")
        assert res.status_code == 200
        data = res.json()
        assert data["classes"] == 15
        assert "%" in data["accuracy"]
        assert float(data["accuracy"].split("%")[0]) >= 95.0
        assert float(data["macro_f1"]) >= 90.0
        assert data["remediation_model"] == "AIOpsSeq2SeqTransformer"
        assert "Zero" in data["privacy"]

    def test_classify_endpoint(self, client):
        res = client.post("/api/v1/ai/classify", json={
            "logMessage": "ERROR: deadlock detected - Process 8412 waits for ExclusiveLock on relation"
        })
        assert res.status_code == 200
        data = res.json()
        assert data["category"] == "POSTGRESQL_DEADLOCK"
        assert data["confidence"] > 0.70

    def test_diagnose_endpoint(self, client):
        res = client.post("/api/v1/ai/diagnose", json={
            "deploymentId": 99,
            "projectName": "catalog-service",
            "version": "v1.4.0",
            "errorLogs": [
                {"message": "Flyway migration checksum mismatch for V2__add_index.sql", "logLevel": "ERROR"}
            ]
        })
        assert res.status_code == 200
        data = res.json()
        assert "Flyway" in data["rootCause"] or "Migration" in data["rootCause"]
        assert len(data["suggestedRemediation"]) > 0

    def test_chat_copilot_endpoint(self, client):
        res = client.post("/api/v1/ai/chat", json={
            "prompt": "Why is the database failing with HikariCP connection pool timeout?"
        })
        assert res.status_code == 200
        data = res.json()
        assert "Database" in data["reply"] or "Hikari" in data["reply"]

    def test_analyze_pipeline_github_actions_compile_and_test(self, client):
        res = client.post("/api/v1/ai/analyze-pipeline", json={
            "runId": 42,
            "projectName": "opspilot-api",
            "workflowName": "CI Build & Test",
            "provider": "GITHUB_ACTIONS",
            "branch": "feature/auth-fix",
            "commitSha": "abc1234def5678",
            "commitMessage": "fix: tighten jwt validation",
            "author": "jestin",
            "status": "FAILED",
            "exitCode": 1,
            "logs": (
                "--- Log File: build/1_Run Maven Tests.txt ---\n"
                "2026-12-09T09:00:00Z [INFO] Running com.opspilot.AuthTest\n"
                "2026-12-09T09:00:02Z ##[error]Tests failed: expected: <200> but was: <401>\n"
                "2026-12-09T09:00:03Z Error: Process completed with exit code 1."
            )
        })
        assert res.status_code == 200
        data = res.json()
        assert data["runId"] == 42
        assert data["errorCategory"] == "TEST_FAILURE"
        assert "Run Maven Tests" in data["failedStep"]
        assert "feature/auth-fix" in data["howItOccurred"]
        assert "1." in data["howToRectify"]
        assert len(data["summary"]) > 10

    def test_analyze_pipeline_docker_failure(self, client):
        res = client.post("/api/v1/ai/analyze-pipeline", json={
            "runId": 77,
            "projectName": "web-edge",
            "workflowName": "Docker Release",
            "branch": "main",
            "commitSha": "99887766",
            "status": "FAILED",
            "logs": (
                "##[group]Build and push Docker image\n"
                "##[error]failed to solve: COPY failed: file not found in build context: dist/index.html"
            )
        })
        assert res.status_code == 200
        data = res.json()
        assert data["errorCategory"] == "DOCKER_BUILD_FAILURE"
        assert "Build and push Docker image" in data["failedStep"]
        assert "Dockerfile" in data["howToRectify"]

    def test_analyze_pipeline_step_summary_fallback(self, client):
        res = client.post("/api/v1/ai/analyze-pipeline", json={
            "runId": 88,
            "projectName": "OpsPilot",
            "workflowName": "CI",
            "branch": "main",
            "commitSha": "abc1234",
            "status": "FAILED",
            "exitCode": 1,
            "logs": "--- Log File: build.txt ---\nStep 1: Checkout -> success\n##[error]Step failed: Run Maven Tests (conclusion=failure)"
        })
        assert res.status_code == 200
        data = res.json()
        assert data["errorCategory"] == "TEST_FAILURE"
        assert data["failedStep"] == "Run Maven Tests"

    def test_analyze_error_kubernetes_and_blackbox(self, client):
        k8s_res = client.post("/api/v1/ai/analyze-error", json={
            "tool": "KUBERNETES",
            "title": "billing-api Pod CrashLoopBackOff",
            "message": "Container exited with CrashLoopBackOff (BeanCreationException)",
            "projectName": "billing-api",
        })
        assert k8s_res.status_code == 200
        k8s_data = k8s_res.json()
        assert k8s_data["tool"] == "KUBERNETES"
        assert "KUBERNETES_CRASHLOOP_BACKOFF" == k8s_data["errorCategory"]
        assert "kubectl logs" in k8s_data["howToRectify"]

        bb_res = client.post("/api/v1/ai/analyze-error", json={
            "tool": "BLACKBOX",
            "title": "Health probe timeout",
            "message": "Probe HTTP GET returned 504 upstream gateway timeout",
            "projectName": "edge-gateway",
        })
        assert bb_res.status_code == 200
        bb_data = bb_res.json()
        assert bb_data["tool"] == "BLACKBOX"
        assert len(bb_data["howItOccurred"]) > 15
        assert "1." in bb_data["howToRectify"]

    def test_batch_classify_and_rare_calibration(self, client, engine):
        res = client.post("/api/v1/ai/classify/batch", json={
            "logMessages": [
                "cgroup out of memory: Killed process 412 (java) total-vm:4218920kB",
                "ERROR connect ECONNREFUSED 10.0.2.15:5432 socket hang up",
                "YamlException: invalid configuration property spring.datasource",
                "INFO request completed in 12ms",
            ]
        })
        assert res.status_code == 200
        data = res.json()
        assert len(data["results"]) == 4
        assert data["results"][0]["category"] == "KUBERNETES_OOM_KILLED"
        assert data["results"][1]["category"] == "NETWORK_CONNECTION_FAILURE"
        assert data["results"][2]["category"] == "CONFIG_FILE_ERROR"
        assert data["engineMode"] == engine.engine_mode

    def test_grounded_evidence_chat_avoids_false_boilerplate(self, client):
        res = client.post("/api/v1/ai/chat", json={
            "prompt": "What is the SLO and deployment status for project #1?",
            "projectName": "payments-api",
            "evidence": [
                "Project #1 (payments-api)",
                "Deployment #12 · SUCCESS",
                "SLO Availability: 99.95% (target 99.90%) · HEALTHY",
                "Memory alert check: none active",
            ],
        })
        assert res.status_code == 200
        data = res.json()
        assert "Neural Signal Assessment" in data["reply"]
        assert "ExitCode 137" not in data["reply"]

        err_res = client.post("/api/v1/ai/chat", json={
            "prompt": "Review incident #9",
            "projectName": "payments-api",
            "evidence": [
                "Incident #9 · CRITICAL · OPEN",
                "cgroup out of memory: Killed process 412 (java)",
            ],
        })
        assert err_res.status_code == 200
        assert "KUBERNETES_OOM_KILLED" in err_res.json()["reply"]

    def test_metrics_and_drift_endpoints(self, client):
        metrics_res = client.get("/api/v1/ai/metrics")
        assert metrics_res.status_code == 200
        metrics_data = metrics_res.json()
        assert metrics_data["ready"] is True
        assert metrics_data["remediation_ready"] is True
        assert metrics_data["test_accuracy"] >= 95.0
        assert metrics_data["macro_f1"] >= 95.0
        assert "onnxruntime_int8" in metrics_data["benchmark"]

        stable_res = client.post("/api/v1/ai/drift-check", json={
            "samples": [
                "cgroup out of memory: Killed process 412 (java)",
                "HikariPool-1 - Connection is not available, request timed out",
            ]
        })
        assert stable_res.status_code == 200
        stable = stable_res.json()
        assert stable["drift_status"] == "STABLE"
        assert stable["sample_count"] == 2

        drift_res = client.post("/api/v1/ai/drift-check", json={
            "samples": [
                "qwertyuiop_novel_token zxcvbnm_unseen_opcode xkcd_untrained_subsystem_v99",
            ]
        })
        assert drift_res.status_code == 200
        drifted = drift_res.json()
        assert drifted["oov_rate_pct"] >= 50.0
        assert drifted["drift_status"] == "DRIFT_DETECTED"

    def test_agent_greeting_uses_workspace_summary_without_telemetry_boilerplate(self, client):
        res = client.post("/api/v1/ai/agent", json={
            "prompt": "hi",
            "workspaceSummary": [
                "Project #1 (payments-api) · ACTIVE · 1 open incident(s)",
            ],
            "availableTools": [
                {"name": "list_projects", "description": "List projects", "parameters": {}},
            ],
            "step": 0,
            "maxSteps": 4,
        })
        assert res.status_code == 200
        data = res.json()
        assert data["type"] == "final"
        assert "Project #1 (payments-api)" in data["reply"]
        assert "0 active telemetry events" not in data["reply"]

    def test_agent_requests_tool_and_synthesizes_action_proposals(self, client):
        step0 = client.post("/api/v1/ai/agent", json={
            "prompt": "Which pods are unhealthy?",
            "activeProjectId": 10,
            "workspaceSummary": ["Project #10 (payments) · ACTIVE"],
            "availableTools": [
                {"name": "get_project_pods", "description": "Check pods", "parameters": {}},
                {"name": "get_incident_details", "description": "Inspect incident", "parameters": {}},
            ],
            "step": 0,
            "maxSteps": 4,
        })
        assert step0.status_code == 200
        d0 = step0.json()
        assert d0["type"] == "tool_call"
        assert d0["tool"] == "get_project_pods"
        assert d0["arguments"]["projectId"] == 10

        step1 = client.post("/api/v1/ai/agent", json={
            "prompt": "Inspect Incident #5 and suggest remediation",
            "activeProjectId": 10,
            "workspaceSummary": ["Project #10 (payments) · ACTIVE"],
            "toolObservations": [
                {
                    "tool": "get_incident_details",
                    "arguments": {"incidentId": 5},
                    "result": (
                        "Incident #5 · CRITICAL · OPEN\n"
                        "cgroup out of memory: Killed process 412 (java)\n"
                        "Runbook available: runbookId=K8S_POD_RESTART · actionType=K8S_RESTART_POD · provider=KUBERNETES · target=payments-web-1 · title=Restart OOM pod"
                    ),
                    "ok": True,
                }
            ],
            "availableTools": [
                {"name": "get_incident_details", "description": "Inspect incident", "parameters": {}},
            ],
            "step": 1,
            "maxSteps": 4,
        })
        assert step1.status_code == 200
        d1 = step1.json()
        assert d1["type"] == "final"
        assert "KUBERNETES_OOM_KILLED" in d1["reply"]
        assert len(d1["proposals"]) == 1
        assert d1["proposals"][0]["actionKind"] == "EXECUTE_REMEDIATION"
        assert d1["proposals"][0]["requiresApproval"] is True
        assert d1["proposals"][0]["payload"]["actionType"] == "K8S_RESTART_POD"
