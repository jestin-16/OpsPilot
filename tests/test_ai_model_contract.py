"""
Model-backed AI artifact verification.

Explicitly verifies that locally provisioned trained artifacts under ai-service/models/
exist, are non-empty, and match the version-controlled canonical taxonomy at
ai-service/contracts/aiops_taxonomy.json.

Never skips silently when artifacts are absent; missing artifacts fail explicitly so
model-backed checks can never be mistaken for passing runs.
"""

from __future__ import annotations

from pathlib import Path

from ai_contract import ContractPaths, validate_model_artifacts

ROOT = Path(__file__).resolve().parent.parent


def test_provisioned_model_artifacts_match_canonical_taxonomy() -> None:
    paths = ContractPaths.from_root(ROOT)
    classes = validate_model_artifacts(
        paths.models_dir,
        paths.taxonomy,
        require_weights=True,
    )
    assert len(classes) == 22
