#!/usr/bin/env python3
"""
OpsPilot End-to-End Model Training Orchestrator
Generates deduplicated 22-class multi-feature telemetry + hard negatives,
merges real LogHub datasets, trains Pre-LN Dual-Pooling Classifier with
temperature calibration + 22-domain Seq2Seq Remediation Generator, and
exports ONNX FP32 + INT8 with full held-out test-set parity verification.
"""

from dataset_generator import build_dataset
from fetch_real_datasets import download_and_process
from train_optimal_model import run_training_pipeline
from train_remediation_model import train_remediation_model
from export_onnx import export_and_benchmark


def train_completely():
    print("\n" + "#" * 78)
    print("  OPSPILOT COMPLETE TRAINING PIPELINE: DATA -> TRAIN -> CALIBRATE -> EXPORT")
    print("#" * 78)
    build_dataset(per_class_target=380)
    download_and_process()
    run_training_pipeline()
    train_remediation_model(epochs=10)
    export_and_benchmark()
    print("\n[✓] Complete OpsPilot training pipeline finished cleanly.")


if __name__ == "__main__":
    train_completely()
