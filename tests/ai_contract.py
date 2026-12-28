"""
Pure standard-library validators for OpsPilot AI taxonomy, cross-stack route contracts,
and provisioned model artifact alignment.

Design rules:
- Zero third-party imports (runs without PyTorch, ONNX Runtime, Ollama, or Docker).
- Never regenerates expected values from the implementation being validated.
- Missing required model artifacts always fail explicitly in model-backed verification.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
import json
from pathlib import Path
import re
from typing import Any

# Independent canonical expectation frozen outside ai-service/models/ and ai-service/engine.py.
EXPECTED_TAXONOMY_CLASSES: tuple[str, ...] = (
    "AUTHENTICATION_FAILURE",
    "BLACKBOX_PROBE_FAILURE",
    "CAPACITY_COST_ANOMALY",
    "CI_BUILD_TEST_FAILURE",
    "CI_PIPELINE_GOVERNANCE_FAILURE",
    "CONFIG_FILE_ERROR",
    "DOCKER_RUNTIME_FAILURE",
    "GENERAL_ERROR",
    "KUBERNETES_CRASHLOOP_BACKOFF",
    "KUBERNETES_OOM_KILLED",
    "METRIC_ANOMALY_SPIKE",
    "NETWORK_CONNECTION_FAILURE",
    "NGINX_UPSTREAM_REFUSED",
    "NODEJS_UNHANDLED_REJECTION",
    "NORMAL_TELEMETRY",
    "POSTGRESQL_DEADLOCK",
    "RESOURCE_EXHAUSTION",
    "SERVICE_CRASH",
    "SLO_ERROR_BUDGET_BREACH",
    "SPRING_BOOT_FLYWAY_MISMATCH",
    "SPRING_BOOT_HIKARICP",
    "WARNING_ANOMALY",
)

EXPECTED_NORMAL_CLASS = "NORMAL_TELEMETRY"
EXPECTED_UNCLASSIFIED_LABEL = "UNCLASSIFIED"

# Python-only server-to-server endpoints invoked by Java services rather than directly by browsers.
INTERNAL_ONLY_ENDPOINTS: frozenset[str] = frozenset(
    {
        "/api/v1/ai/diagnose",
        "/api/v1/ai/analyze-pipeline",
        "/api/v1/ai/analyze-error",
        "/api/v1/ai/agent",
    }
)

EXPECTED_FEATURE_KEYS: frozenset[str] = frozenset(
    {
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
)

EXPECTED_FRONTEND_AI_WRAPPERS: dict[str, str] = {
    "/api/v1/ai/query": "POST",
    "/api/v1/ai/chat": "POST",
    "/api/v1/ai/classify": "POST",
    "/api/v1/ai/classify/batch": "POST",
    "/api/v1/ai/health": "GET",
    "/api/v1/ai/model-info": "GET",
    "/api/v1/ai/metrics": "GET",
    "/api/v1/ai/drift-check": "POST",
    "/api/v1/ai/capabilities": "GET",
    "/api/v1/ai/assess-risk": "POST",
}

REQUIRED_MODEL_ARTIFACTS: tuple[str, ...] = (
    "classes.json",
    "tokenizer.json",
    "calibration.json",
    "opspilot_aiops_champion.pt",
    "opspilot_aiops_champion.onnx",
    "opspilot_aiops_champion_int8.onnx",
)


@dataclass(frozen=True)
class ContractPaths:
    taxonomy: Path
    engine: Path
    service: Path
    spring_controller: Path
    frontend_api: Path
    models_dir: Path

    @classmethod
    def from_root(cls, root: Path) -> "ContractPaths":
        return cls(
            taxonomy=root / "ai-service" / "contracts" / "aiops_taxonomy.json",
            engine=root / "ai-service" / "engine.py",
            service=root / "ai-service" / "service.py",
            spring_controller=(
                root
                / "backend"
                / "observability-service"
                / "src"
                / "main"
                / "java"
                / "com"
                / "opspilot"
                / "controller"
                / "AiAssistantController.java"
            ),
            frontend_api=root / "frontend" / "src" / "services" / "api.ts",
            models_dir=root / "ai-service" / "models",
        )


def validate_taxonomy_mapping(
    classes_list: Any,
    cat2idx: Any,
    source_label: str,
    expected_classes: tuple[str, ...] = EXPECTED_TAXONOMY_CLASSES,
) -> list[str]:
    """Validates exact 22 unique labels, stable ordering, and cat2idx correspondence."""
    if not isinstance(classes_list, list):
        raise AssertionError(f"{source_label}: 'classes' must be a list")
    if not all(isinstance(label, str) and label.strip() == label and label for label in classes_list):
        raise AssertionError(f"{source_label}: 'classes' contains non-string, blank, or padded labels")

    seen: set[str] = set()
    duplicates: list[str] = []
    for label in classes_list:
        if label in seen:
            duplicates.append(label)
        seen.add(label)
    if duplicates:
        raise AssertionError(f"{source_label}: duplicate class labels detected: {sorted(set(duplicates))}")

    expected_set = set(expected_classes)
    actual_set = set(classes_list)
    missing = sorted(expected_set - actual_set)
    extra = sorted(actual_set - expected_set)
    if missing or extra or len(classes_list) != len(expected_classes):
        raise AssertionError(
            f"{source_label}: expected {len(expected_classes)} classes; "
            f"got {len(classes_list)} (missing={missing}, extra={extra})"
        )

    if tuple(classes_list) != expected_classes:
        mismatches = [
            f"idx {idx}: expected {exp!r}, got {act!r}"
            for idx, (exp, act) in enumerate(zip(expected_classes, classes_list))
            if exp != act
        ]
        raise AssertionError(f"{source_label}: class ordering mismatch: {mismatches}")

    if not isinstance(cat2idx, dict):
        raise AssertionError(f"{source_label}: 'cat2idx' must be an object")

    expected_cat2idx = {name: idx for idx, name in enumerate(expected_classes)}
    if cat2idx != expected_cat2idx:
        diffs = []
        for key in sorted(set(cat2idx.keys()) | set(expected_cat2idx.keys())):
            if cat2idx.get(key) != expected_cat2idx.get(key):
                diffs.append(f"{key!r}: expected {expected_cat2idx.get(key)!r}, got {cat2idx.get(key)!r}")
        raise AssertionError(f"{source_label}: cat2idx mismatch against canonical ordering: {diffs}")

    return list(classes_list)


def load_canonical_taxonomy(taxonomy_path: Path) -> list[str]:
    if not taxonomy_path.is_file():
        raise AssertionError(f"Canonical taxonomy file missing: {taxonomy_path}")
    payload = json.loads(taxonomy_path.read_text(encoding="utf-8"))
    if payload.get("schema_version") != 1:
        raise AssertionError(f"{taxonomy_path}: expected schema_version=1, got {payload.get('schema_version')!r}")
    if payload.get("taxonomy_id") != "opspilot-aiops-22":
        raise AssertionError(f"{taxonomy_path}: unexpected taxonomy_id {payload.get('taxonomy_id')!r}")
    if payload.get("normal_class") != EXPECTED_NORMAL_CLASS:
        raise AssertionError(
            f"{taxonomy_path}: expected normal_class={EXPECTED_NORMAL_CLASS!r}, got {payload.get('normal_class')!r}"
        )
    if payload.get("unclassified_label") != EXPECTED_UNCLASSIFIED_LABEL:
        raise AssertionError(
            f"{taxonomy_path}: expected unclassified_label={EXPECTED_UNCLASSIFIED_LABEL!r}, "
            f"got {payload.get('unclassified_label')!r}"
        )
    classes = validate_taxonomy_mapping(
        payload.get("classes"),
        payload.get("cat2idx"),
        str(taxonomy_path),
    )
    if payload.get("class_count") != len(classes):
        raise AssertionError(
            f"{taxonomy_path}: class_count={payload.get('class_count')!r} != {len(classes)}"
        )
    fault_count = len([c for c in classes if c != EXPECTED_NORMAL_CLASS])
    if payload.get("fault_class_count") != fault_count:
        raise AssertionError(
            f"{taxonomy_path}: fault_class_count={payload.get('fault_class_count')!r} != {fault_count}"
        )
    return classes


def load_feature_model_map(engine_path: Path) -> dict[str, dict[str, Any]]:
    tree = ast.parse(engine_path.read_text(encoding="utf-8"), filename=str(engine_path))
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id == "FEATURE_MODEL_MAP" and node.value is not None:
                return ast.literal_eval(node.value)
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == "FEATURE_MODEL_MAP":
                    return ast.literal_eval(node.value)
    raise AssertionError(f"FEATURE_MODEL_MAP not found in {engine_path}")


def load_python_routes(service_path: Path) -> dict[str, str]:
    """Returns mapping of FastAPI path -> HTTP method (uppercase)."""
    text = service_path.read_text(encoding="utf-8")
    routes: dict[str, str] = {}
    for method, path in re.findall(r'@app\.(get|post|put|delete)\("([^"]+)"', text):
        if path in routes and routes[path] != method.upper():
            raise AssertionError(f"{service_path}: conflicting methods for route {path}")
        routes[path] = method.upper()
    if not routes:
        raise AssertionError(f"No FastAPI routes found in {service_path}")
    return routes


def load_spring_routes(controller_path: Path) -> dict[str, str]:
    """Returns mapping of full /api/v1/ai/... path -> HTTP method (uppercase)."""
    text = controller_path.read_text(encoding="utf-8")
    base_match = re.search(r'@RequestMapping\(\s*(?:\{[^}]*"(/api/v1/ai)"[^}]*\}|"(/api/v1/ai)")\s*\)', text)
    if not base_match:
        raise AssertionError(f"{controller_path}: missing @RequestMapping base path '/api/v1/ai'")

    routes: dict[str, str] = {}
    for method, subpath in re.findall(r'@(Get|Post|Put|Delete)Mapping\("([^"]+)"\)', text):
        full_path = f"/api/v1/ai{subpath}"
        routes[full_path] = method.upper()
    if not routes:
        raise AssertionError(f"No Spring handler mappings found in {controller_path}")
    return routes


def load_frontend_ai_wrappers(frontend_api_path: Path) -> dict[str, str]:
    """Extracts axiosInstance HTTP method + /ai/... paths from frontend/src/services/api.ts."""
    text = frontend_api_path.read_text(encoding="utf-8")
    pattern = re.compile(
        r"axiosInstance\.(get|post|put|delete)\s*(?:<[\s\S]*?>)?\s*\(\s*(['\"`])(/ai/[^'\"`]+)\2"
    )
    wrappers: dict[str, str] = {}
    for method, _quote, rel_path in pattern.findall(text):
        full_path = f"/api/v1{rel_path}"
        upper_method = method.upper()
        if full_path in wrappers and wrappers[full_path] != upper_method:
            raise AssertionError(
                f"{frontend_api_path}: conflicting methods for {full_path}: "
                f"{wrappers[full_path]} vs {upper_method}"
            )
        wrappers[full_path] = upper_method
    if not wrappers:
        raise AssertionError(f"No frontend /ai/ API wrappers found in {frontend_api_path}")
    return wrappers


def validate_source_contracts(paths: ContractPaths) -> None:
    """Validates canonical taxonomy, FEATURE_MODEL_MAP, Python, Spring, and frontend contracts."""
    classes = load_canonical_taxonomy(paths.taxonomy)
    valid_classes = set(classes)
    feature_map = load_feature_model_map(paths.engine)
    python_routes = load_python_routes(paths.service)
    spring_routes = load_spring_routes(paths.spring_controller)
    frontend_wrappers = load_frontend_ai_wrappers(paths.frontend_api)

    actual_keys = set(feature_map.keys())
    missing_keys = sorted(EXPECTED_FEATURE_KEYS - actual_keys)
    extra_keys = sorted(actual_keys - EXPECTED_FEATURE_KEYS)
    if missing_keys or extra_keys:
        raise AssertionError(
            f"FEATURE_MODEL_MAP keys drift (missing={missing_keys}, unexpected={extra_keys})"
        )

    referenced_endpoints: set[str] = set()
    for key, spec in feature_map.items():
        if not isinstance(spec.get("feature"), str) or not spec["feature"].strip():
            raise AssertionError(f"{key}: missing feature label")
        endpoints = spec.get("endpoints")
        models = spec.get("models")
        feature_classes = spec.get("classes")
        if not isinstance(endpoints, list) or not endpoints:
            raise AssertionError(f"{key}: missing endpoints")
        if not isinstance(models, list) or not models:
            raise AssertionError(f"{key}: missing models")

        for ep in endpoints:
            if ep not in python_routes:
                raise AssertionError(f"{key}: endpoint {ep!r} missing from {paths.service.name}")
            referenced_endpoints.add(ep)

        if isinstance(feature_classes, str):
            if feature_classes not in {"ALL_22_CLASSES", "ALL_21_FAULT_CLASSES"}:
                raise AssertionError(f"{key}: unknown class marker {feature_classes!r}")
        elif isinstance(feature_classes, list) and feature_classes:
            if len(feature_classes) != len(set(feature_classes)):
                raise AssertionError(f"{key}: duplicate classes in {feature_classes!r}")
            unknown = sorted(set(feature_classes) - valid_classes)
            if unknown:
                raise AssertionError(f"{key}: unknown class names {unknown}")
        else:
            raise AssertionError(f"{key}: empty or invalid classes declaration")

    unmapped_python_routes = sorted(set(python_routes.keys()) - referenced_endpoints)
    if unmapped_python_routes:
        raise AssertionError(f"Python routes missing from FEATURE_MODEL_MAP: {unmapped_python_routes}")

    missing_internal = sorted(INTERNAL_ONLY_ENDPOINTS - set(python_routes.keys()))
    if missing_internal:
        raise AssertionError(f"Internal-only endpoints missing from Python service: {missing_internal}")

    public_endpoints = referenced_endpoints - INTERNAL_ONLY_ENDPOINTS
    for ep in sorted(public_endpoints):
        if ep not in spring_routes:
            raise AssertionError(f"Public endpoint {ep!r} missing from {paths.spring_controller.name}")
        if spring_routes[ep] != python_routes[ep]:
            raise AssertionError(
                f"HTTP method mismatch for {ep!r}: "
                f"Python={python_routes[ep]}, Spring={spring_routes[ep]}"
            )

    direct_internal_calls = sorted(set(frontend_wrappers.keys()) & INTERNAL_ONLY_ENDPOINTS)
    if direct_internal_calls:
        raise AssertionError(
            f"Frontend api.ts must not call internal-only AI routes directly: {direct_internal_calls}"
        )

    for ep, expected_method in sorted(EXPECTED_FRONTEND_AI_WRAPPERS.items()):
        if ep not in frontend_wrappers:
            raise AssertionError(f"Frontend api.ts missing wrapper for {expected_method} {ep}")
        if frontend_wrappers[ep] != expected_method:
            raise AssertionError(
                f"Frontend api.ts HTTP method mismatch for {ep}: "
                f"expected {expected_method}, got {frontend_wrappers[ep]}"
            )
        if ep not in spring_routes:
            raise AssertionError(
                f"Frontend api.ts wrapper {ep} has no matching route in {paths.spring_controller.name}"
            )
        if spring_routes[ep] != frontend_wrappers[ep]:
            raise AssertionError(
                f"Method mismatch between frontend api.ts and Spring controller for {ep}: "
                f"frontend={frontend_wrappers[ep]}, Spring={spring_routes[ep]}"
            )

    for ep, method in sorted(frontend_wrappers.items()):
        if ep not in spring_routes:
            raise AssertionError(f"Frontend api.ts calls unmapped Spring AI route: {method} {ep}")
        if spring_routes[ep] != method:
            raise AssertionError(
                f"Frontend api.ts method mismatch for {ep}: frontend={method}, Spring={spring_routes[ep]}"
            )


def validate_model_artifacts(
    models_dir: Path,
    taxonomy_path: Path,
    require_weights: bool = True,
) -> list[str]:
    """
    Verifies provisioned model artifacts match the version-controlled canonical taxonomy.
    Raises AssertionError with explicit missing-artifact diagnostics instead of skipping.
    """
    canonical_classes = load_canonical_taxonomy(taxonomy_path)

    if not models_dir.is_dir():
        raise AssertionError(
            f"Model-backed verification failed: model directory not provisioned at {models_dir}. "
            "Run source-only checks via tests/test_ai_feature_contract.py when weights are absent."
        )

    required_files = REQUIRED_MODEL_ARTIFACTS if require_weights else ("classes.json",)
    missing_or_empty = [
        name
        for name in required_files
        if not (models_dir / name).is_file() or (models_dir / name).stat().st_size == 0
    ]
    if missing_or_empty:
        raise AssertionError(
            f"Model-backed verification failed: missing or empty required artifacts in {models_dir}: "
            f"{missing_or_empty}"
        )

    classes_path = models_dir / "classes.json"
    classes_payload = json.loads(classes_path.read_text(encoding="utf-8"))
    actual_classes = validate_taxonomy_mapping(
        classes_payload.get("classes"),
        classes_payload.get("cat2idx"),
        str(classes_path),
        expected_classes=tuple(canonical_classes),
    )

    eval_report_path = models_dir / "evaluation_report.json"
    if eval_report_path.is_file():
        report = json.loads(eval_report_path.read_text(encoding="utf-8"))
        dataset_stats = report.get("dataset_stats", {})
        if dataset_stats and dataset_stats.get("num_classes") != len(canonical_classes):
            raise AssertionError(
                f"{eval_report_path}: dataset_stats.num_classes={dataset_stats.get('num_classes')!r} "
                f"!= {len(canonical_classes)}"
            )
        missing_in_report = sorted(set(canonical_classes) - set(report.keys()))
        if missing_in_report:
            raise AssertionError(
                f"{eval_report_path}: missing per-class metrics for {missing_in_report}"
            )

    return actual_classes
