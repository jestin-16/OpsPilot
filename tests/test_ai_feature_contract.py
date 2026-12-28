"""
Source-only cross-stack AI contract tests and negative mutation regressions.

Runs without trained model weights, ONNX artifacts, PyTorch, Ollama, Docker,
or production credentials. For provisioned model artifact verification, run:
    ai-service/.venv/bin/python -m pytest -q tests/test_ai_model_contract.py
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil

import pytest

from ai_contract import (
    ContractPaths,
    EXPECTED_TAXONOMY_CLASSES,
    load_canonical_taxonomy,
    validate_model_artifacts,
    validate_source_contracts,
)

ROOT = Path(__file__).resolve().parent.parent


def _copy_contract_fixture(tmp_path: Path) -> ContractPaths:
    src = ContractPaths.from_root(ROOT)
    dst_root = tmp_path / "repo"
    dst = ContractPaths.from_root(dst_root)
    for src_file, dst_file in (
        (src.taxonomy, dst.taxonomy),
        (src.engine, dst.engine),
        (src.service, dst.service),
        (src.spring_controller, dst.spring_controller),
        (src.frontend_api, dst.frontend_api),
    ):
        dst_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_file, dst_file)
    return dst


def test_source_only_taxonomy_and_cross_stack_contracts() -> None:
    paths = ContractPaths.from_root(ROOT)
    classes = load_canonical_taxonomy(paths.taxonomy)
    assert len(classes) == 22
    assert len(set(classes)) == 22
    assert tuple(classes) == EXPECTED_TAXONOMY_CLASSES
    validate_source_contracts(paths)


def test_negative_swapped_class_indices_fail(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    payload = json.loads(paths.taxonomy.read_text(encoding="utf-8"))
    first, second = payload["classes"][0], payload["classes"][1]
    payload["cat2idx"][first], payload["cat2idx"][second] = (
        payload["cat2idx"][second],
        payload["cat2idx"][first],
    )
    paths.taxonomy.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(AssertionError, match="cat2idx mismatch"):
        validate_source_contracts(paths)

    # Also prove swapping order in BOTH classes[] and cat2idx fails against canonical ordering.
    payload["classes"][0], payload["classes"][1] = second, first
    paths.taxonomy.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(AssertionError, match="class ordering mismatch"):
        validate_source_contracts(paths)


def test_negative_missing_trained_class_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    payload = json.loads(paths.taxonomy.read_text(encoding="utf-8"))
    dropped = payload["classes"].pop()
    payload["cat2idx"].pop(dropped)
    payload["class_count"] = len(payload["classes"])
    paths.taxonomy.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(AssertionError, match="missing="):
        validate_source_contracts(paths)

    # Also verify model-backed validator catches a missing class in classes.json.
    models_dir = tmp_path / "models"
    models_dir.mkdir()
    (models_dir / "classes.json").write_text(
        json.dumps({"classes": payload["classes"], "cat2idx": payload["cat2idx"]}),
        encoding="utf-8",
    )
    with pytest.raises(AssertionError, match="missing="):
        validate_model_artifacts(
            models_dir,
            ContractPaths.from_root(ROOT).taxonomy,
            require_weights=False,
        )


def test_negative_duplicate_label_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    payload = json.loads(paths.taxonomy.read_text(encoding="utf-8"))
    payload["classes"][-1] = payload["classes"][0]
    paths.taxonomy.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(AssertionError, match="duplicate class labels"):
        validate_source_contracts(paths)


def test_negative_feature_referencing_unknown_class_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    engine_text = paths.engine.read_text(encoding="utf-8")
    assert '"METRIC_ANOMALY_SPIKE"' in engine_text
    paths.engine.write_text(
        engine_text.replace('"METRIC_ANOMALY_SPIKE"', '"UNKNOWN_SYNTHETIC_CLASS"', 1),
        encoding="utf-8",
    )

    with pytest.raises(AssertionError, match="unknown class names"):
        validate_source_contracts(paths)


def test_negative_removed_python_endpoint_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    service_text = paths.service.read_text(encoding="utf-8")
    target = '@app.post("/api/v1/ai/assess-risk", response_model=RiskAssessmentResponse)'
    assert target in service_text
    paths.service.write_text(service_text.replace(target, '# removed endpoint', 1), encoding="utf-8")

    with pytest.raises(AssertionError, match="/api/v1/ai/assess-risk"):
        validate_source_contracts(paths)


def test_negative_changed_spring_endpoint_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    controller_text = paths.spring_controller.read_text(encoding="utf-8")
    target = '@GetMapping("/capabilities")'
    assert target in controller_text
    paths.spring_controller.write_text(
        controller_text.replace(target, '@GetMapping("/capabilities-renamed")', 1),
        encoding="utf-8",
    )

    with pytest.raises(AssertionError, match="/api/v1/ai/capabilities"):
        validate_source_contracts(paths)

    # Also verify HTTP method drift fails.
    paths.spring_controller.write_text(
        controller_text.replace(target, '@PostMapping("/capabilities")', 1),
        encoding="utf-8",
    )
    with pytest.raises(AssertionError, match="HTTP method mismatch"):
        validate_source_contracts(paths)


def test_negative_inconsistent_frontend_wrapper_fails(tmp_path: Path) -> None:
    paths = _copy_contract_fixture(tmp_path)
    api_text = paths.frontend_api.read_text(encoding="utf-8")
    target = "axiosInstance.get('/ai/capabilities')"
    assert target in api_text
    paths.frontend_api.write_text(
        api_text.replace(target, "axiosInstance.post('/ai/capabilities')", 1),
        encoding="utf-8",
    )

    with pytest.raises(AssertionError, match="HTTP method mismatch"):
        validate_source_contracts(paths)

    # Also verify calling an internal-only endpoint directly fails.
    paths.frontend_api.write_text(
        api_text.replace(target, "axiosInstance.post('/ai/agent')", 1),
        encoding="utf-8",
    )
    with pytest.raises(AssertionError, match="internal-only"):
        validate_source_contracts(paths)


def test_negative_missing_model_artifacts_produce_explicit_failure(tmp_path: Path) -> None:
    canonical_taxonomy = ContractPaths.from_root(ROOT).taxonomy
    absent_dir = tmp_path / "no-models-here"
    with pytest.raises(AssertionError, match="model directory not provisioned"):
        validate_model_artifacts(absent_dir, canonical_taxonomy, require_weights=True)

    empty_dir = tmp_path / "empty-models"
    empty_dir.mkdir()
    with pytest.raises(AssertionError, match="missing or empty required artifacts"):
        validate_model_artifacts(empty_dir, canonical_taxonomy, require_weights=True)
