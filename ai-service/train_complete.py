#!/usr/bin/env python3
"""
OpsPilot End-to-End Model Training Orchestrator
Generates domain telemetry, fetches LogHub production datasets, trains both
Champion Dual-Pooling Classifier + Seq2Seq Remediation Generator, and exports ONNX INT8.
"""

from dataset_generator import build_dataset
from fetch_real_datasets import download_and_process
from train_optimal_model import run_training_pipeline
from train_remediation_model import train_remediation_model
from export_onnx import export_and_benchmark


def train_completely():
    print("\n" + "#" * 75)
    print("  OPSPILOT COMPLETE TRAINING PIPELINE: DATASET -> TRAIN -> EXPORT -> SERVE")
    print("#" * 75)
    build_dataset(2400)
    download_and_process()
    run_training_pipeline()
    train_remediation_model(epochs=6)
    export_and_benchmark()
    print("\n[✓] Complete OpsPilot training pipeline finished cleanly.")


if __name__ == "__main__":
    train_completely()
