"""
Reproducible AI model evaluation & parity benchmark (read-only on models/datasets).

Outputs JSON and Markdown reports to a separate directory (`output/ai_eval_2026_12_27/`
by default) without modifying any trained models or dataset files.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any

import numpy as np
import onnxruntime as ort
import torch

ROOT = Path(__file__).resolve().parents[2]
AI_DIR = ROOT / "ai-service"
sys.path.insert(0, str(AI_DIR))

from engine import OpsPilotAiEngine  # noqa: E402
from model_def import LogTokenizer, OptimizedLogTransformer  # noqa: E402

REALISTIC_FIXTURES: list[tuple[str, str, str]] = [
    # (group, expected_category, message)
    ("tls_ok", "NORMAL_TELEMETRY", "INFO TLS handshake completed with peer 10.0.1.5 using TLSv1.3 cipher TLS_AES_256_GCM_SHA384"),
    ("tls_ok", "NORMAL_TELEMETRY", "INFO SSL certificate renewed successfully for api.opspilot.local; valid for 89 days"),
    ("tls_fail", "NETWORK_CONNECTION_FAILURE", "ERROR TLS handshake failed: x509: certificate signed by unknown authority"),
    ("tls_fail", "NETWORK_CONNECTION_FAILURE", "SSLHandshakeException: PKIX path building failed: unable to find valid certification path"),
    ("hikari_init", "NORMAL_TELEMETRY", "INFO HikariPool-1 - Start completed."),
    ("hikari_init", "NORMAL_TELEMETRY", "INFO HikariPool-1 - Starting... maxPoolSize=20 minIdle=5"),
    ("hikari_exhaust", "SPRING_BOOT_HIKARICP", "ERROR HikariPool-1 - Connection is not available, request timed out after 30001ms."),
    ("hikari_exhaust", "SPRING_BOOT_HIKARICP", "HikariPool-1 - Failed to initialize pool: connection pool exhausted"),
    ("ci_timeout", "CI_PIPELINE_GOVERNANCE_FAILURE", "GitHub Actions CI step timed out after 15 minutes waiting for runner"),
    ("ci_timeout", "CI_PIPELINE_GOVERNANCE_FAILURE", "GitLab CI pipeline exceeded job timeout (3600s) during integration stage"),
    ("ci_timeout", "CI_PIPELINE_GOVERNANCE_FAILURE", "Jenkins pipeline aborted: step timed out waiting for agent response"),
    ("node_reject", "NODEJS_UNHANDLED_REJECTION", "UnhandledPromiseRejectionWarning: TypeError: Cannot read properties of undefined (reading 'user')"),
    ("node_reject", "NODEJS_UNHANDLED_REJECTION", "node:internal/process/promises:289 triggerUncaughtException(err, true)"),
    ("oom", "KUBERNETES_OOM_KILLED", "Memory cgroup out of memory: Killed process 819 (node) total-vm:2418920kB"),
    ("oom", "KUBERNETES_OOM_KILLED", "Last State: Terminated Reason: OOMKilled Exit Code: 137"),
    ("oom", "KUBERNETES_OOM_KILLED", "java.lang.OutOfMemoryError: GC overhead limit exceeded in worker-pool"),
    ("recovery", "NORMAL_TELEMETRY", "INFO SLO availability healthy: 99.98% (target 99.90%) with 98% error budget remaining"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Incident #42 resolved: upstream service recovered and latency back to 45ms"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Retry succeeded on attempt 2/5; PostgreSQL pool healthy, 0 deadlocks in last hour"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Pod payments-api-6d98c Ready 1/1; previous CrashLoopBackOff resolved after rollback"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Test suite passed: rejected invalid credentials with HTTP 401 as expected"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Alert recovered: memory utilization dropped from 95% to 48%"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Blackbox probe https://checkout.example.com/health HTTP 200 OK in 62ms"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Deployment v2.3.1 completed cleanly with 0 failed health checks"),
    ("recovery", "NORMAL_TELEMETRY", "INFO Verified deadlock detected recovery handler unit test passed"),
    ("benign_warn", "WARNING_ANOMALY", "WARN Slow query took 1420ms on orders table; consider adding composite index"),
    ("benign_info", "NORMAL_TELEMETRY", "GET /api/v1/health HTTP/1.1 200 OK 4ms"),
    ("auth_fail", "AUTHENTICATION_FAILURE", "ERROR 401 Unauthorized: invalid JWT signature on POST /api/v1/projects"),
    ("auth_fail", "AUTHENTICATION_FAILURE", "FATAL: password authentication failed for user \"opspilot\""),
    ("deadlock", "POSTGRESQL_DEADLOCK", "ERROR: deadlock detected - Process 912 waits for ShareLock on transaction 44123"),
    ("flyway", "SPRING_BOOT_FLYWAY_MISMATCH", "FlywayValidateException: Migration checksum mismatch for migration version 18"),
    ("docker", "DOCKER_RUNTIME_FAILURE", "docker: Error response from daemon: Conflict. The container name \"/api\" is already in use"),
    ("nginx", "NGINX_UPSTREAM_REFUSED", "connect() failed (111: Connection refused) while connecting to upstream, server: api.local"),
    ("blackbox", "BLACKBOX_PROBE_FAILURE", "Blackbox HTTP probe returned 503 Service Unavailable for https://api.example.com/ready"),
    ("slo", "SLO_ERROR_BUDGET_BREACH", "SLO availability breach: checkout-api observed 97.4% vs 99.9% target (26x burn rate)"),
    ("cost", "CAPACITY_COST_ANOMALY", "AWS cost anomaly detected: Amazon EC2 daily spend jumped to $980 vs $210 baseline"),
]


def _normalize_template(msg: str) -> str:
    t = msg.lower()
    t = re.sub(r"\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?", "<TIME>", t)
    t = re.sub(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", "<IP>", t)
    t = re.sub(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", "<UUID>", t)
    t = re.sub(r"\b0x[0-9a-f]+\b", "<HEX>", t)
    t = re.sub(r"\$\d+(?:,\d{3})*(?:\.\d+)?", "<USD>", t)
    t = re.sub(r"\b\d+(?:\.\d+)?\s*(?:ms|s|kb|mb|gb|%)\b", "<QTY>", t)
    t = re.sub(r"\b\d+\b", "<N>", t)
    return re.sub(r"\s+", " ", t).strip()


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def _softmax_np(logits: np.ndarray, temperature: float) -> np.ndarray:
    scaled = logits / max(temperature, 1e-3)
    shifted = scaled - np.max(scaled, axis=-1, keepdims=True)
    ex = np.exp(shifted)
    return ex / np.sum(ex, axis=-1, keepdims=True)


def _ece(probs: np.ndarray, y_true: np.ndarray, bins: int = 15) -> float:
    confs = probs.max(axis=1)
    preds = probs.argmax(axis=1)
    correct = (preds == y_true).astype(np.float64)
    edges = np.linspace(0.0, 1.0, bins + 1)
    total = len(y_true)
    err = 0.0
    for i in range(bins):
        lo, hi = edges[i], edges[i + 1]
        mask = (confs >= lo) & (confs <= hi if i == bins - 1 else confs < hi)
        if mask.any():
            err += (mask.sum() / total) * abs(correct[mask].mean() - confs[mask].mean())
    return float(err)


def _metrics_from_preds(preds: list[str], labels: list[str], classes: list[str]) -> dict[str, Any]:
    per_class: dict[str, dict[str, Any]] = {}
    tp_map: dict[str, int] = Counter()
    fp_map: dict[str, int] = Counter()
    fn_map: dict[str, int] = Counter()
    support_map: dict[str, int] = Counter(labels)
    for y, p in zip(labels, preds):
        if y == p:
            tp_map[y] += 1
        else:
            fp_map[p] += 1
            fn_map[y] += 1
    correct = sum(tp_map.values())
    total = len(labels)
    f1s: list[float] = []
    for cls in classes:
        sup = support_map.get(cls, 0)
        tp = tp_map.get(cls, 0)
        fp = fp_map.get(cls, 0)
        fn = fn_map.get(cls, 0)
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        if sup > 0:
            f1s.append(f1)
        per_class[cls] = {
            "support": sup,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
        }
    normal_total = sum(1 for y in labels if y == "NORMAL_TELEMETRY")
    normal_fp = sum(1 for y, p in zip(labels, preds) if y == "NORMAL_TELEMETRY" and p != "NORMAL_TELEMETRY")
    abstentions = sum(1 for p in preds if p == "UNCLASSIFIED")
    return {
        "total": total,
        "accuracy": round(correct / max(total, 1), 4),
        "macro_f1": round(float(np.mean(f1s)) if f1s else 0.0, 4),
        "normal_total": normal_total,
        "normal_false_positives": normal_fp,
        "normal_fp_rate": round(normal_fp / max(normal_total, 1), 4),
        "abstentions": abstentions,
        "per_class": per_class,
    }


def _bench_latency(fn, seqs_b1, seqs_b100, warmup: int = 10, iters_b1: int = 100, iters_b100: int = 20) -> dict[str, Any]:
    for _ in range(warmup):
        fn(seqs_b1)
    t_b1 = []
    for _ in range(iters_b1):
        t0 = time.perf_counter()
        fn(seqs_b1)
        t_b1.append((time.perf_counter() - t0) * 1000.0)
    for _ in range(3):
        fn(seqs_b100)
    t_b100 = []
    for _ in range(iters_b100):
        t0 = time.perf_counter()
        fn(seqs_b100)
        t_b100.append((time.perf_counter() - t0) * 1000.0)
    return {
        "batch1_p50_ms": round(float(np.percentile(t_b1, 50)), 3),
        "batch1_p95_ms": round(float(np.percentile(t_b1, 95)), 3),
        "batch100_p50_ms": round(float(np.percentile(t_b100, 50)), 3),
        "batch100_p95_ms": round(float(np.percentile(t_b100, 95)), 3),
    }


def run(out_dir: Path) -> dict[str, Any]:
    np.random.seed(42)
    torch.manual_seed(42)
    out_dir.mkdir(parents=True, exist_ok=True)

    models_dir = AI_DIR / "models"
    data_dir = AI_DIR / "data"

    engine = OpsPilotAiEngine(models_dir=str(models_dir))
    classes = engine.classes
    tok = LogTokenizer.load(str(models_dir / "tokenizer.json"))
    temp = engine.temperature

    # Load datasets
    master = _load_jsonl(data_dir / "master_aiops_telemetry.jsonl")
    heldout = _load_jsonl(data_dir / "heldout_test_split.jsonl")
    ood = _load_jsonl(data_dir / "ood_feature_benchmark.jsonl")

    # Leakage & overlap analysis
    heldout_msgs = {r["message"] for r in heldout}
    heldout_tmpls = {_normalize_template(r["message"]) for r in heldout}
    train_candidates = [r for r in master if r["message"] not in heldout_msgs]
    train_tmpls = {_normalize_template(r["message"]) for r in train_candidates}
    tmpl_overlap = len(train_tmpls & heldout_tmpls)
    exact_ood_in_master = sum(1 for r in ood if r["message"] in {m["message"] for m in master})
    ood_tmpl_in_train = sum(1 for r in ood if _normalize_template(r["message"]) in train_tmpls)

    # Check source/service/time fields if present
    master_sources = Counter(str(r.get("source") or r.get("service") or "unknown") for r in master)
    heldout_sources = Counter(str(r.get("source") or r.get("service") or "unknown") for r in heldout)
    source_overlap = sorted(set(master_sources) & set(heldout_sources))

    # Load all three runtimes
    pt_model = OptimizedLogTransformer(
        vocab_size=len(tok.word2idx),
        num_classes=len(classes),
        d_model=256,
        nhead=8,
        dim_feedforward=512,
        dropout=0.0,
    )
    pt_model.load_state_dict(torch.load(models_dir / "opspilot_aiops_champion.pt", map_location="cpu", weights_only=True))
    pt_model.eval()

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(4, max(1, os.cpu_count() or 2))
    opts.inter_op_num_threads = 1
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess_fp32 = ort.InferenceSession(str(models_dir / "opspilot_aiops_champion.onnx"), sess_options=opts, providers=["CPUExecutionProvider"])
    sess_int8 = ort.InferenceSession(str(models_dir / "opspilot_aiops_champion_int8.onnx"), sess_options=opts, providers=["CPUExecutionProvider"])

    def pt_logits(seqs):
        with torch.no_grad():
            return pt_model(torch.tensor(seqs, dtype=torch.long)).numpy()

    def fp32_logits(seqs):
        return sess_fp32.run(None, {"input_ids": np.asarray(seqs, dtype=np.int64)})[0]

    def int8_logits(seqs):
        return sess_int8.run(None, {"input_ids": np.asarray(seqs, dtype=np.int64)})[0]

    def eval_dataset(rows: list[dict[str, Any]], dataset_name: str) -> dict[str, Any]:
        messages = [r["message"] for r in rows]
        labels = [r["category"] for r in rows]
        y_idx = np.array([classes.index(y) for y in labels], dtype=np.int64)
        seqs = tok.encode_batch(messages, max_len=64)

        l_pt = pt_logits(seqs)
        l_fp32 = fp32_logits(seqs)
        l_int8 = int8_logits(seqs)

        result: dict[str, Any] = {
            "dataset": dataset_name,
            "count": len(rows),
            "fp32_max_logit_diff": round(float(np.max(np.abs(l_pt - l_fp32))), 7),
            "int8_max_logit_diff": round(float(np.max(np.abs(l_pt - l_int8))), 5),
            "runtimes": {},
        }
        raw_pred_lists: dict[str, list[str]] = {}
        for rt_name, logits in (("pytorch_fp32", l_pt), ("onnx_fp32", l_fp32), ("onnx_int8", l_int8)):
            probs_raw = _softmax_np(logits, 1.0)
            probs_cal = _softmax_np(logits, temp)
            raw_cats = [classes[int(i)] for i in probs_cal.argmax(axis=1)]
            raw_pred_lists[rt_name] = raw_cats
            override_cats = [
                engine._calibrate_prediction(msg, cat, float(probs_cal[idx].max()))[0]
                for idx, (msg, cat) in enumerate(zip(messages, raw_cats))
            ]
            result["runtimes"][rt_name] = {
                "ece_before_temp": round(_ece(probs_raw, y_idx), 5),
                "ece_after_temp": round(_ece(probs_cal, y_idx), 5),
                "without_signature_override": _metrics_from_preds(raw_cats, labels, classes),
                "with_signature_override": _metrics_from_preds(override_cats, labels, classes),
            }
        n = len(rows)
        result["pt_vs_fp32_agreement"] = round(sum(a == b for a, b in zip(raw_pred_lists["pytorch_fp32"], raw_pred_lists["onnx_fp32"])) / max(n, 1), 5)
        result["pt_vs_int8_agreement"] = round(sum(a == b for a, b in zip(raw_pred_lists["pytorch_fp32"], raw_pred_lists["onnx_int8"])) / max(n, 1), 5)
        return result

    heldout_eval = eval_dataset(heldout, "heldout_test_split.jsonl")
    ood_eval = eval_dataset(ood, "ood_feature_benchmark.jsonl")

    # Realistic fixture evaluation (with and without signature override)
    fix_msgs = [m for _, _, m in REALISTIC_FIXTURES]
    fix_labels = [c for _, c, _ in REALISTIC_FIXTURES]
    fix_seqs = tok.encode_batch(fix_msgs, max_len=64)
    l_fix_pt = pt_logits(fix_seqs)
    l_fix_int8 = int8_logits(fix_seqs)
    p_fix_int8 = _softmax_np(l_fix_int8, temp)
    p_fix_pt = _softmax_np(l_fix_pt, temp)
    fixture_misses_raw = []
    fixture_misses_ovr = []
    for (grp, exp, msg), idx in zip(REALISTIC_FIXTURES, range(len(REALISTIC_FIXTURES))):
        raw_cat = classes[int(p_fix_int8[idx].argmax())]
        raw_conf = float(p_fix_int8[idx].max())
        ovr_cat, ovr_conf = engine._calibrate_prediction(msg, raw_cat, raw_conf)
        if raw_cat != exp:
            fixture_misses_raw.append({"group": grp, "expected": exp, "predicted": raw_cat, "conf": round(raw_conf, 4), "message": msg})
        if ovr_cat != exp:
            fixture_misses_ovr.append({"group": grp, "expected": exp, "predicted": ovr_cat, "conf": round(ovr_conf, 4), "message": msg})

    # Latency benchmark
    seqs_b1 = tok.encode_batch(["ERROR: deadlock detected on relation 16398"], max_len=64)
    seqs_b100 = tok.encode_batch([heldout[i % len(heldout)]["message"] for i in range(100)], max_len=64)
    latency = {
        "pytorch_fp32": _bench_latency(pt_logits, seqs_b1, seqs_b100),
        "onnx_fp32": _bench_latency(fp32_logits, seqs_b1, seqs_b100),
        "onnx_int8": _bench_latency(int8_logits, seqs_b1, seqs_b100),
    }

    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "seed": 42,
        "engine_mode": engine.engine_mode,
        "temperature": temp,
        "classes_count": len(classes),
        "caveat": "heldout_test_split.jsonl and ood_feature_benchmark.jsonl are project-curated/generated datasets, not live held-out production logs. Metrics reflect benchmark consistency, not production accuracy.",
        "leakage_audit": {
            "master_rows": len(master),
            "heldout_rows": len(heldout),
            "ood_rows": len(ood),
            "train_template_count": len(train_tmpls),
            "heldout_template_count": len(heldout_tmpls),
            "template_overlap_train_vs_heldout": tmpl_overlap,
            "template_overlap_pct_of_heldout": round(tmpl_overlap / max(len(heldout_tmpls), 1) * 100, 2),
            "ood_exact_in_master": exact_ood_in_master,
            "ood_template_in_train": ood_tmpl_in_train,
            "source_label_overlap": source_overlap,
        },
        "heldout_eval": heldout_eval,
        "ood_eval": ood_eval,
        "realistic_fixtures": {
            "total": len(REALISTIC_FIXTURES),
            "onnx_int8_raw_correct": len(REALISTIC_FIXTURES) - len(fixture_misses_raw),
            "onnx_int8_with_override_correct": len(REALISTIC_FIXTURES) - len(fixture_misses_ovr),
            "misses_without_override": fixture_misses_raw,
            "misses_with_override": fixture_misses_ovr,
            "pt_vs_int8_fixture_agreement": round(
                sum(int(p_fix_pt[i].argmax()) == int(p_fix_int8[i].argmax()) for i in range(len(REALISTIC_FIXTURES))) / len(REALISTIC_FIXTURES),
                4,
            ),
        },
        "latency_ms": latency,
        "artifact_sha256_prefix": {
            name: hashlib.sha256((models_dir / name).read_bytes()).hexdigest()[:16]
            for name in ("opspilot_aiops_champion.pt", "opspilot_aiops_champion.onnx", "opspilot_aiops_champion_int8.onnx")
        },
    }

    (out_dir / "eval_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    md_lines = [
        "# OpsPilot AI Reproducible Evaluation Report",
        "",
        f"- Generated: `{report['generated_at']}` (seed `{report['seed']}`)",
        f"- Engine mode: `{engine.engine_mode}` · Classes: `{len(classes)}` · Temp: `{temp}`",
        f"- Note: {report['caveat']}",
        "",
        "## Partition Leakage Audit",
        f"- Master rows: `{len(master)}` | Held-out rows: `{len(heldout)}` | OOD rows: `{len(ood)}`",
        f"- Normalized template overlap (train vs held-out): `{tmpl_overlap}` / `{len(heldout_tmpls)}` (`{report['leakage_audit']['template_overlap_pct_of_heldout']}%`)",
        f"- OOD exact messages in master: `{exact_ood_in_master}` | OOD template matches in train: `{ood_tmpl_in_train}`",
        "",
        "## Held-Out Split Runtime Parity",
        f"- PT vs ONNX FP32 agreement: `{heldout_eval['pt_vs_fp32_agreement']*100:.3f}%` (max logit diff `{heldout_eval['fp32_max_logit_diff']}`)",
        f"- PT vs ONNX INT8 agreement: `{heldout_eval['pt_vs_int8_agreement']*100:.3f}%` (max logit diff `{heldout_eval['int8_max_logit_diff']}`)",
        "",
        "| Runtime | ECE (raw) | ECE (temp) | Raw Acc | Raw Macro-F1 | Override Acc | Override Macro-F1 | Normal FP |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for rt_name, rt in heldout_eval["runtimes"].items():
        w0 = rt["without_signature_override"]
        w1 = rt["with_signature_override"]
        md_lines.append(
            f"| `{rt_name}` | {rt['ece_before_temp']} | {rt['ece_after_temp']} | "
            f"{w0['accuracy']*100:.2f}% | {w0['macro_f1']*100:.2f}% | "
            f"{w1['accuracy']*100:.2f}% | {w1['macro_f1']*100:.2f}% | {w0['normal_false_positives']}/{w0['normal_total']} |"
        )
    md_lines.extend([
        "",
        "## Realistic Fixtures (36 cases)",
        f"- ONNX INT8 raw: `{report['realistic_fixtures']['onnx_int8_raw_correct']}/{len(REALISTIC_FIXTURES)}`",
        f"- ONNX INT8 w/ signature override: `{report['realistic_fixtures']['onnx_int8_with_override_correct']}/{len(REALISTIC_FIXTURES)}`",
        f"- Misses w/ override: `{len(fixture_misses_ovr)}`",
        "",
        "## Inference Latency (CPU)",
        "| Runtime | Batch 1 p50 (ms) | Batch 1 p95 (ms) | Batch 100 p50 (ms) | Batch 100 p95 (ms) |",
        "| --- | --- | --- | --- | --- |",
    ])
    for rt_name, lat in latency.items():
        md_lines.append(f"| `{rt_name}` | {lat['batch1_p50_ms']} | {lat['batch1_p95_ms']} | {lat['batch100_p50_ms']} | {lat['batch100_p95_ms']} |")
    (out_dir / "eval_report.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=str(ROOT / "output" / "ai_eval_2026_12_27"))
    args = parser.parse_args()
    report = run(Path(args.out_dir))
    print(json.dumps({
        "leakage_audit": report["leakage_audit"],
        "heldout_fp32_agreement": report["heldout_eval"]["pt_vs_fp32_agreement"],
        "heldout_int8_agreement": report["heldout_eval"]["pt_vs_int8_agreement"],
        "realistic_raw": report["realistic_fixtures"]["onnx_int8_raw_correct"],
        "realistic_override": report["realistic_fixtures"]["onnx_int8_with_override_correct"],
        "misses_with_override": report["realistic_fixtures"]["misses_with_override"],
        "latency_ms": report["latency_ms"],
    }, indent=2))


if __name__ == "__main__":
    main()
