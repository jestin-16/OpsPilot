"""
Export Champion OpsPilot Transformer to ONNX and INT8 Quantization.
Benchmarks PyTorch vs ONNX Runtime FP32 vs ONNX Runtime INT8.
"""

import os
import json
import time
import numpy as np
import torch
from onnxruntime.quantization import quantize_dynamic, QuantType
import onnxruntime as ort

from model_def import LogTokenizer, OptimizedLogTransformer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(BASE_DIR, "models")

PYTORCH_MODEL_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.pt")
ONNX_FP32_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.onnx")
ONNX_INT8_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion_int8.onnx")
TOKENIZER_PATH = os.path.join(MODELS_DIR, "tokenizer.json")
CLASSES_PATH = os.path.join(MODELS_DIR, "classes.json")
BENCHMARK_PATH = os.path.join(MODELS_DIR, "onnx_benchmark_report.json")

def export_and_benchmark():
    print("=" * 60)
    print("OpsPilot Sovereign Model: ONNX Export & INT8 Quantization")
    print("=" * 60)

    # 1. Load Tokenizer & Metadata
    tokenizer = LogTokenizer.load(TOKENIZER_PATH)
    with open(CLASSES_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)
    classes = meta["classes"] if isinstance(meta, dict) and "classes" in meta else meta

    vocab_size = len(tokenizer.word2idx)
    num_classes = len(classes)
    print(f"Loaded Tokenizer: {vocab_size} tokens | Classes: {num_classes}")

    # 2. Load PyTorch Model
    model = OptimizedLogTransformer(vocab_size=vocab_size, num_classes=num_classes)
    state_dict = torch.load(PYTORCH_MODEL_PATH, map_location="cpu")
    model.load_state_dict(state_dict)
    model.eval()
    print(f"Loaded PyTorch Champion Checkpoint from {PYTORCH_MODEL_PATH}")

    # 3. Export to ONNX FP32 (batch=2 dummy prevents tracer from folding batch=1 constants)
    dummy_input = torch.randint(0, vocab_size, (2, 64), dtype=torch.long)
    print(f"Exporting to ONNX FP32: {ONNX_FP32_PATH}...")
    torch.onnx.export(
        model,
        dummy_input,
        ONNX_FP32_PATH,
        input_names=["input_ids"],
        output_names=["logits"],
        dynamic_axes={
            "input_ids": {0: "batch_size", 1: "seq_len"},
            "logits": {0: "batch_size"}
        },
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    fp32_size_mb = os.path.getsize(ONNX_FP32_PATH) / (1024 * 1024)
    print(f"ONNX FP32 export complete! File size: {fp32_size_mb:.2f} MB")

    # 4. Quantize to INT8
    print(f"Quantizing to INT8: {ONNX_INT8_PATH}...")
    quantize_dynamic(
        model_input=ONNX_FP32_PATH,
        model_output=ONNX_INT8_PATH,
        weight_type=QuantType.QInt8
    )
    int8_size_mb = os.path.getsize(ONNX_INT8_PATH) / (1024 * 1024)
    print(f"ONNX INT8 quantization complete! File size: {int8_size_mb:.2f} MB (Compression: {(1 - int8_size_mb/fp32_size_mb)*100:.1f}%)")

    # 5. Parity Check
    sample_text = "cgroup out of memory: Killed process 412 (java) total-vm:4218920kB"
    sample_ids = tokenizer.encode(sample_text, max_len=64)
    sample_tensor = torch.tensor([sample_ids], dtype=torch.long)

    with torch.no_grad():
        pt_out = model(sample_tensor).numpy()

    sess_fp32 = ort.InferenceSession(ONNX_FP32_PATH, providers=["CPUExecutionProvider"])
    onnx_fp32_out = sess_fp32.run(None, {"input_ids": np.array([sample_ids], dtype=np.int64)})[0]

    sess_int8 = ort.InferenceSession(ONNX_INT8_PATH, providers=["CPUExecutionProvider"])
    onnx_int8_out = sess_int8.run(None, {"input_ids": np.array([sample_ids], dtype=np.int64)})[0]

    max_diff_fp32 = float(np.max(np.abs(pt_out - onnx_fp32_out)))
    pred_pt = classes[int(np.argmax(pt_out))]
    pred_onnx = classes[int(np.argmax(onnx_fp32_out))]
    pred_int8 = classes[int(np.argmax(onnx_int8_out))]
    print(f"Numerical Parity Check:")
    print(f"  PyTorch Prediction:     {pred_pt} (Top score: {float(np.max(pt_out)):.4f})")
    print(f"  ONNX FP32 Prediction:   {pred_onnx} (Max diff from PyTorch: {max_diff_fp32:.6f})")
    print(f"  ONNX INT8 Prediction:   {pred_int8} (Top score: {float(np.max(onnx_int8_out)):.4f})")
    assert pred_pt == pred_onnx == pred_int8, f"Mismatch in predictions! {pred_pt} vs {pred_onnx} vs {pred_int8}"

    batch_sample = np.array([sample_ids, sample_ids, sample_ids, sample_ids], dtype=np.int64)
    batch_int8_out = sess_int8.run(None, {"input_ids": batch_sample})[0]
    assert batch_int8_out.shape == (4, num_classes), f"Unexpected ONNX batch shape: {batch_int8_out.shape}"
    print(f"  ONNX Dynamic Batch [4]: OK ({batch_int8_out.shape})")

    # 6. Latency Benchmarks
    print("\nRunning Inference Latency Benchmarks (200 iterations each on CPU)...")
    np_input = np.array([sample_ids], dtype=np.int64)

    # Warmup
    for _ in range(20):
        _ = model(sample_tensor)
        _ = sess_fp32.run(None, {"input_ids": np_input})
        _ = sess_int8.run(None, {"input_ids": np_input})

    # Benchmark PyTorch FP32
    pt_times = []
    with torch.no_grad():
        for _ in range(200):
            t0 = time.perf_counter()
            _ = model(sample_tensor)
            pt_times.append((time.perf_counter() - t0) * 1000)

    # Benchmark ONNX Runtime FP32
    onnx_fp32_times = []
    for _ in range(200):
        t0 = time.perf_counter()
        _ = sess_fp32.run(None, {"input_ids": np_input})
        onnx_fp32_times.append((time.perf_counter() - t0) * 1000)

    # Benchmark ONNX Runtime INT8
    onnx_int8_times = []
    for _ in range(200):
        t0 = time.perf_counter()
        _ = sess_int8.run(None, {"input_ids": np_input})
        onnx_int8_times.append((time.perf_counter() - t0) * 1000)

    results = {
        "hardware": "Intel Core i5-11400H @ 2.70GHz (AVX-512)",
        "iterations": 200,
        "pytorch_fp32": {
            "mean_ms": round(float(np.mean(pt_times)), 2),
            "p50_ms": round(float(np.median(pt_times)), 2),
            "p95_ms": round(float(np.percentile(pt_times, 95)), 2),
            "p99_ms": round(float(np.percentile(pt_times, 99)), 2),
            "throughput_req_per_sec": round(1000.0 / float(np.mean(pt_times)), 1),
            "model_size_mb": round(os.path.getsize(PYTORCH_MODEL_PATH) / (1024 * 1024), 2)
        },
        "onnxruntime_fp32": {
            "mean_ms": round(float(np.mean(onnx_fp32_times)), 2),
            "p50_ms": round(float(np.median(onnx_fp32_times)), 2),
            "p95_ms": round(float(np.percentile(onnx_fp32_times, 95)), 2),
            "p99_ms": round(float(np.percentile(onnx_fp32_times, 99)), 2),
            "throughput_req_per_sec": round(1000.0 / float(np.mean(onnx_fp32_times)), 1),
            "model_size_mb": round(fp32_size_mb, 2)
        },
        "onnxruntime_int8": {
            "mean_ms": round(float(np.mean(onnx_int8_times)), 2),
            "p50_ms": round(float(np.median(onnx_int8_times)), 2),
            "p95_ms": round(float(np.percentile(onnx_int8_times, 95)), 2),
            "p99_ms": round(float(np.percentile(onnx_int8_times, 99)), 2),
            "throughput_req_per_sec": round(1000.0 / float(np.mean(onnx_int8_times)), 1),
            "model_size_mb": round(int8_size_mb, 2),
            "speedup_vs_pytorch": round(float(np.mean(pt_times)) / float(np.mean(onnx_int8_times)), 2)
        }
    }

    print("\n" + "=" * 60)
    print("BENCHMARK SUMMARY RESULTS:")
    print("=" * 60)
    print(f"PyTorch FP32:       Mean: {results['pytorch_fp32']['mean_ms']}ms | P95: {results['pytorch_fp32']['p95_ms']}ms | Size: {results['pytorch_fp32']['model_size_mb']}MB")
    print(f"ONNX Runtime FP32:  Mean: {results['onnxruntime_fp32']['mean_ms']}ms | P95: {results['onnxruntime_fp32']['p95_ms']}ms | Size: {results['onnxruntime_fp32']['model_size_mb']}MB")
    print(f"ONNX Runtime INT8:  Mean: {results['onnxruntime_int8']['mean_ms']}ms | P95: {results['onnxruntime_int8']['p95_ms']}ms | Size: {results['onnxruntime_int8']['model_size_mb']}MB")
    print(f"Speedup vs PyTorch: {results['onnxruntime_int8']['speedup_vs_pytorch']}x faster!")
    print(f"Throughput INT8:    {results['onnxruntime_int8']['throughput_req_per_sec']} requests/sec on single core")

    with open(BENCHMARK_PATH, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"\nSaved benchmark results to {BENCHMARK_PATH}")

if __name__ == "__main__":
    export_and_benchmark()
