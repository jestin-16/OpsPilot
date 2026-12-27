"""
Cross-stack AI feature contract test (docs/ANTIGRAVITY_PROMPTS.md #1).

Verifies that FEATURE_MODEL_MAP in ai-service/engine.py stays synchronized with:
- trained class taxonomy (ai-service/models/model_classes.json)
- FastAPI routes declared in ai-service/service.py
- public Spring gateway endpoints in AiAssistantController.java
- frontend API wrappers in frontend/src/services/api.ts
"""

from __future__ import annotations

import ast
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
ENGINE_PATH = ROOT / "ai-service" / "engine.py"
SERVICE_PATH = ROOT / "ai-service" / "service.py"
CLASSES_PATH = ROOT / "ai-service" / "models" / "classes.json"
CONTROLLER_PATH = (
    ROOT
    / "backend"
    / "observability-service"
    / "src"
    / "main"
    / "java"
    / "com"
    / "opspilot"
    / "controller"
    / "AiAssistantController.java"
)
FRONTEND_API_PATH = ROOT / "frontend" / "src" / "services" / "api.ts"

# Python-only server-to-server endpoints invoked by Java services rather than directly by browsers.
INTERNAL_ONLY_ENDPOINTS = {
    "/api/v1/ai/diagnose",
    "/api/v1/ai/analyze-pipeline",
    "/api/v1/ai/analyze-error",
    "/api/v1/ai/agent",
}

EXPECTED_FEATURE_KEYS = {
    "log_classification",
    "deployment_diagnostics",
    "deployment_risk_assessment",
    "cicd_pipeline_intelligence",
    "cross_tool_error_notifications",
    "kubernetes_pod_monitoring",
    "docker_runtime_monitoring",
    "blackbox_synthetic_probes",
    "prometheus_anomaly_monitoring",
    "slo_error_budgets",
    "capacity_aws_cost_optimization",
    "incident_investigation_remediation",
    "sovereign_copilot_agent",
    "drift_and_model_governance",
}


def _load_feature_model_map() -> dict[str, dict]:
    tree = ast.parse(ENGINE_PATH.read_text(encoding="utf-8"), filename=str(ENGINE_PATH))
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id == "FEATURE_MODEL_MAP" and node.value is not None:
                return ast.literal_eval(node.value)
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == "FEATURE_MODEL_MAP":
                    return ast.literal_eval(node.value)
    raise AssertionError("FEATURE_MODEL_MAP not found in ai-service/engine.py")


def _load_python_routes() -> set[str]:
    text = SERVICE_PATH.read_text(encoding="utf-8")
    return set(re.findall(r'@app\.(?:get|post|put|delete)\("([^"]+)"', text))


def _load_spring_routes() -> set[str]:
    text = CONTROLLER_PATH.read_text(encoding="utf-8")
    subpaths = re.findall(r'@(?:Get|Post|Put|Delete)Mapping\("([^"]+)"\)', text)
    return {f"/api/v1/ai{sub}" for sub in subpaths}


def test_feature_model_map_keys_classes_and_python_routes() -> None:
    feature_map = _load_feature_model_map()
    python_routes = _load_python_routes()
    classes_payload = json.loads(CLASSES_PATH.read_text(encoding="utf-8"))
    classes_list = classes_payload["classes"]
    cat2idx = classes_payload["cat2idx"]
    assert isinstance(classes_list, list) and len(classes_list) == 22, (
        f"Expected 22 trained classes, got {len(classes_list)}"
    )
    assert cat2idx == {name: idx for idx, name in enumerate(classes_list)}, (
        "cat2idx mapping in classes.json does not match classes list ordering"
    )
    valid_classes = set(classes_list)

    missing_keys = EXPECTED_FEATURE_KEYS - set(feature_map.keys())
    assert not missing_keys, f"Missing expected FEATURE_MODEL_MAP keys: {sorted(missing_keys)}"

    for key, spec in feature_map.items():
        assert isinstance(spec.get("feature"), str) and spec["feature"].strip(), f"{key}: missing feature label"
        endpoints = spec.get("endpoints")
        models = spec.get("models")
        classes = spec.get("classes")
        assert isinstance(endpoints, list) and endpoints, f"{key}: missing endpoints"
        assert isinstance(models, list) and models, f"{key}: missing models"

        for ep in endpoints:
            assert ep in python_routes, f"{key}: stale endpoint {ep!r} not found in ai-service/service.py"

        if isinstance(classes, str):
            assert classes in {"ALL_22_CLASSES", "ALL_21_FAULT_CLASSES"}, f"{key}: unknown class marker {classes!r}"
        else:
            assert isinstance(classes, list) and classes, f"{key}: empty classes list"
            unknown = set(classes) - valid_classes
            assert not unknown, f"{key}: invalid class names {sorted(unknown)}"


def test_public_ai_endpoints_match_spring_controller_and_frontend_api() -> None:
    feature_map = _load_feature_model_map()
    spring_routes = _load_spring_routes()
    frontend_api = FRONTEND_API_PATH.read_text(encoding="utf-8")

    referenced_endpoints = {
        ep for spec in feature_map.values() for ep in spec["endpoints"]
    }
    public_endpoints = referenced_endpoints - INTERNAL_ONLY_ENDPOINTS
    missing_in_spring = public_endpoints - spring_routes
    assert not missing_in_spring, (
        f"Public FEATURE_MODEL_MAP endpoints missing from AiAssistantController: {sorted(missing_in_spring)}"
    )

    for suffix in (
        "/ai/health",
        "/ai/metrics",
        "/ai/capabilities",
        "/ai/assess-risk",
        "/ai/drift-check",
        "/ai/classify/batch",
    ):
        assert f"'{suffix}'" in frontend_api or f"`{suffix}`" in frontend_api, (
            f"Frontend api.ts missing wrapper for {suffix}"
        )
