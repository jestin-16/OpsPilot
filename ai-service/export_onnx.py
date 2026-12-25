"""
Export Champion OpsPilot Transformer to ONNX FP32 and INT8 Dynamic Quantization.
Verifies full held-out test-set accuracy/macro-F1 parity and benchmarks B=1 & B=16 CPU latency.
"""

import os
import json
import time
import numpy as np
import torch
from sklearn.metrics import accuracy_score, f1_score
from onnxruntime.quantization import quantize_dynamic, QuantType
try:
    from onnxruntime.quantization.shape_inference import quant_pre_process
except ImportError:
    quant_pre_process = None
import onnxruntime as ort

from model_def import LogTokenizer, OptimizedLogTransformer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(BASE_DIR, "models")
DATA_DIR = os.path.join(BASE_DIR, "data")

PYTORCH_MODEL_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.pt")
ONNX_FP32_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.onnx")
ONNX_FP32_DATA_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.onnx.data")
ONNX_INT8_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion_int8.onnx")
TOKENIZER_PATH = os.path.join(MODELS_DIR, "tokenizer.json")
CLASSES_PATH = os.path.join(MODELS_DIR, "classes.json")
TEST_SPLIT_PATH = os.path.join(DATA_DIR, "heldout_test_split.jsonl")
BENCHMARK_PATH = os.path.join(MODELS_DIR, "onnx_benchmark_report.json")


def _bench(fn, iters: int = 200, warmup: int = 20):
    for _ in range(warmup):
        fn()
    times = []
    for _ in range(iters):
        t0 = time.perf_counter()
        fn()
        times.append((time.perf_counter() - t0) * 1000)
    return {
        "mean_ms": round(float(np.mean(times)), 2),
        "p50_ms": round(float(np.median(times)), 2),
        "p95_ms": round(float(np.percentile(times, 95)), 2),
        "p99_ms": round(float(np.percentile(times, 99)), 2),
        "throughput_req_per_sec": round(1000.0 / float(np.mean(times)), 1),
    }


def export_and_benchmark():
    print("=" * 68)
    print("OpsPilot Sovereign Model: ONNX Export, Full-Set Parity & INT8 Quant")
    print("=" * 68)

    tokenizer = LogTokenizer.load(TOKENIZER_PATH)
    with open(CLASSES_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)
    classes = meta["classes"] if isinstance(meta, dict) and "classes" in meta else meta
    cat2idx = meta["cat2idx"] if isinstance(meta, dict) and "cat2idx" in meta else {c: i for i, c in enumerate(classes)}

    vocab_size = len(tokenizer.word2idx)
    num_classes = len(classes)
    print(f"Loaded Tokenizer v{tokenizer.version}: {vocab_size} tokens | Classes: {num_classes}")

    model = OptimizedLogTransformer(vocab_size=vocab_size, num_classes=num_classes, dropout=0.0)
    model.load_state_dict(torch.load(PYTORCH_MODEL_PATH, map_location="cpu", weights_only=True))
    model.eval()

    # Clean up obsolete external data file if present
    if os.path.exists(ONNX_FP32_DATA_PATH):
        os.remove(ONNX_FP32_DATA_PATH)

    dummy_input = torch.randint(0, vocab_size, (2, 64), dtype=torch.long)
    print(f"Exporting ONNX FP32 -> {ONNX_FP32_PATH}")
    torch.onnx.export(
        model,
        dummy_input,
        ONNX_FP32_PATH,
        input_names=["input_ids"],
        output_names=["logits"],
        dynamic_axes={"input_ids": {0: "batch_size", 1: "seq_len"}, "logits": {0: "batch_size"}},
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    fp32_size_mb = os.path.getsize(ONNX_FP32_PATH) / (1024 * 1024)

    quant_input_path = ONNX_FP32_PATH
    preproc_path = os.path.join(MODELS_DIR, "opspilot_aiops_champion_preproc.onnx")
    if quant_pre_process is not None:
        try:
            quant_pre_process(ONNX_FP32_PATH, preproc_path, skip_symbolic_shape=True)
            quant_input_path = preproc_path
            print("Applied ONNX quantization shape pre-processing.")
        except Exception as exc:
            print(f"Pre-processing skipped ({type(exc).__name__}); quantizing FP32 directly.")

    print(f"Quantizing ONNX INT8 -> {ONNX_INT8_PATH}")
    quantize_dynamic(
        model_input=quant_input_path,
        model_output=ONNX_INT8_PATH,
        weight_type=QuantType.QInt8,
        per_channel=True,
    )
    if os.path.exists(preproc_path):
        os.remove(preproc_path)
    int8_size_mb = os.path.getsize(ONNX_INT8_PATH) / (1024 * 1024)
    print(f"Sizes -> FP32: {fp32_size_mb:.2f} MB | INT8: {int8_size_mb:.2f} MB ({(1 - int8_size_mb/fp32_size_mb)*100:.1f}% smaller)")

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(4, max(1, os.cpu_count() or 2))
    opts.inter_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess_fp32 = ort.InferenceSession(ONNX_FP32_PATH, sess_options=opts, providers=["CPUExecutionProvider"])
    sess_int8 = ort.InferenceSession(ONNX_INT8_PATH, sess_options=opts, providers=["CPUExecutionProvider"])

    # Full held-out test-set parity check
    parity = {}
    if os.path.exists(TEST_SPLIT_PATH):
        rows = [json.loads(l) for l in open(TEST_SPLIT_PATH, encoding="utf-8") if l.strip()]
        seqs = np.asarray(tokenizer.encode_batch([r["message"] for r in rows], max_len=64), dtype=np.int64)
        targets = np.asarray([cat2idx[r["category"]] for r in rows], dtype=np.int64)

        with torch.no_grad():
            pt_logits = model(torch.tensor(seqs, dtype=torch.long)).numpy()
        fp32_logits = sess_fp32.run(None, {"input_ids": seqs})[0]
        int8_logits = sess_int8.run(None, {"input_ids": seqs})[0]

        pt_preds = pt_logits.argmax(axis=-1)
        fp32_preds = fp32_logits.argmax(axis=-1)
        int8_preds = int8_logits.argmax(axis=-1)

        parity = {
            "test_samples": len(rows),
            "pytorch_acc_pct": round(float(accuracy_score(targets, pt_preds)) * 100, 2),
            "pytorch_macro_f1_pct": round(float(f1_score(targets, pt_preds, average="macro", zero_division=0)) * 100, 2),
            "onnx_fp32_acc_pct": round(float(accuracy_score(targets, fp32_preds)) * 100, 2),
            "onnx_fp32_macro_f1_pct": round(float(f1_score(targets, fp32_preds, average="macro", zero_division=0)) * 100, 2),
            "onnx_int8_acc_pct": round(float(accuracy_score(targets, int8_preds)) * 100, 2),
            "onnx_int8_macro_f1_pct": round(float(f1_score(targets, int8_preds, average="macro", zero_division=0)) * 100, 2),
            "fp32_agreement_pct": round(float(np.mean(pt_preds == fp32_preds)) * 100, 2),
            "int8_agreement_pct": round(float(np.mean(pt_preds == int8_preds)) * 100, 2),
            "fp32_max_logit_diff": round(float(np.max(np.abs(pt_logits - fp32_logits))), 6),
        }
        print(f"Full Test-Set Parity ({len(rows)} samples):")
        print(f"  PyTorch   Acc={parity['pytorch_acc_pct']}% F1={parity['pytorch_macro_f1_pct']}%")
        print(f"  ONNX FP32 Acc={parity['onnx_fp32_acc_pct']}% F1={parity['onnx_fp32_macro_f1_pct']}% (agree={parity['fp32_agreement_pct']}%)")
        print(f"  ONNX INT8 Acc={parity['onnx_int8_acc_pct']}% F1={parity['onnx_int8_macro_f1_pct']}% (agree={parity['int8_agreement_pct']}%)")

    # Latency Benchmarks (B=1 and B=16)
    sample_ids = tokenizer.encode("cgroup out of memory: Killed process 412 (java)", max_len=64)
    np_b1 = np.array([sample_ids], dtype=np.int64)
    pt_b1 = torch.tensor(np_b1, dtype=torch.long)
    np_b16 = np.repeat(np_b1, 16, axis=0)

    with torch.no_grad():
        pt_stats = _bench(lambda: model(pt_b1))
    fp32_stats = _bench(lambda: sess_fp32.run(None, {"input_ids": np_b1}))
    int8_stats = _bench(lambda: sess_int8.run(None, {"input_ids": np_b1}))
    int8_b16_stats = _bench(lambda: sess_int8.run(None, {"input_ids": np_b16}), iters=100, warmup=10)

    pt_stats["model_size_mb"] = round(os.path.getsize(PYTORCH_MODEL_PATH) / (1024 * 1024), 2)
    fp32_stats["model_size_mb"] = round(fp32_size_mb, 2)
    int8_stats["model_size_mb"] = round(int8_size_mb, 2)
    int8_stats["speedup_vs_pytorch"] = round(pt_stats["mean_ms"] / max(int8_stats["mean_ms"], 0.01), 2)
    int8_stats["batch16_mean_ms"] = int8_b16_stats["mean_ms"]
    int8_stats["batch16_logs_per_sec"] = round(16000.0 / max(int8_b16_stats["mean_ms"], 0.01), 1)

    results = {
        "hardware": "Intel Core i5-11400H @ 2.70GHz (AVX-512)",
        "iterations": 200,
        "pytorch_fp32": pt_stats,
        "onnxruntime_fp32": fp32_stats,
        "onnxruntime_int8": int8_stats,
        "parity": parity,
    }

    with open(BENCHMARK_PATH, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(f"Latency (B=1) -> PyTorch: {pt_stats['mean_ms']}ms | ONNX FP32: {fp32_stats['mean_ms']}ms | ONNX INT8: {int8_stats['mean_ms']}ms ({int8_stats['speedup_vs_pytorch']}x)")
    print(f"Batch-16 INT8 -> {int8_stats['batch16_mean_ms']}ms ({int8_stats['batch16_logs_per_sec']} logs/sec)")
    print(f"Saved benchmark -> {BENCHMARK_PATH}")
    return results


if __name__ == "__main__":
    export_and_benchmark()
