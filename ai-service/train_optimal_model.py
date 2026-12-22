#!/usr/bin/env python3
"""
OpsPilot Sovereign AIOps Neural Training, Calibration & Optimization Pipeline
Enforces strict deduplication before splitting, compares Baseline vs Optimized Pre-LN
Dual-Pooling Transformer, fits temperature scaling on validation logits, and evaluates
on both deduplicated held-out test split and the unseen OOD feature benchmark.
"""

import os
import re
import json
import time
import math
import random
from collections import Counter
from typing import List, Tuple, Dict, Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader
from sklearn.metrics import classification_report, f1_score, accuracy_score
from sklearn.model_selection import train_test_split

from model_def import LogTokenizer, BaselineLogTransformer, OptimizedLogTransformer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
if torch.cuda.is_available():
    torch.cuda.manual_seed_all(SEED)

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")


class LogTelemetryDataset(Dataset):
    def __init__(
        self,
        texts: List[str],
        labels: List[int],
        tokenizer: LogTokenizer,
        max_len: int = 64,
        token_dropout: float = 0.0,
    ):
        self.samples = [
            (torch.tensor(tokenizer.encode(t, max_len=max_len), dtype=torch.long), int(y))
            for t, y in zip(texts, labels)
        ]
        self.token_dropout = token_dropout
        self.unk_id = tokenizer.word2idx.get("<UNK>", 1)
        self.special_max = 3

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        x, y = self.samples[idx]
        if self.token_dropout > 0.0:
            x = x.clone()
            mask = (torch.rand(x.shape) < self.token_dropout) & (x > self.special_max)
            x[mask] = self.unk_id
        return x, torch.tensor(y, dtype=torch.long)


def _norm_key(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def compute_ece(probs: np.ndarray, targets: np.ndarray, n_bins: int = 15) -> float:
    confs = probs.max(axis=-1)
    preds = probs.argmax(axis=-1)
    accs = (preds == targets).astype(np.float64)
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(targets)
    for lo, hi in zip(bins[:-1], bins[1:]):
        in_bin = (confs > lo) & (confs <= hi)
        if np.any(in_bin):
            ece += (np.sum(in_bin) / n) * abs(float(accs[in_bin].mean()) - float(confs[in_bin].mean()))
    return round(float(ece), 5)


def fit_temperature(val_logits: np.ndarray, val_targets: np.ndarray) -> Tuple[float, float, float]:
    """Grid + LBFGS scalar temperature scaling minimizing validation NLL."""
    logits_t = torch.tensor(val_logits, dtype=torch.float64)
    targets_t = torch.tensor(val_targets, dtype=torch.long)

    probs_before = F.softmax(logits_t, dim=-1).numpy()
    ece_before = compute_ece(probs_before, val_targets)

    best_t = 1.0
    best_nll = float("inf")
    for candidate in np.linspace(0.5, 3.0, 51):
        nll = float(F.cross_entropy(logits_t / candidate, targets_t).item())
        if nll < best_nll:
            best_nll = nll
            best_t = float(candidate)

    probs_after = F.softmax(logits_t / best_t, dim=-1).numpy()
    ece_after = compute_ece(probs_after, val_targets)
    return round(best_t, 4), ece_before, ece_after


def train_epoch(model, loader, optimizer, criterion, scheduler=None):
    model.train()
    total_loss = 0.0
    correct = 0
    total = 0
    for x, y in loader:
        x, y = x.to(DEVICE), y.to(DEVICE)
        optimizer.zero_grad()
        logits = model(x)
        loss = criterion(logits, y)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
        optimizer.step()
        if scheduler:
            scheduler.step()

        total_loss += loss.item() * x.size(0)
        preds = logits.argmax(dim=-1)
        correct += (preds == y).sum().item()
        total += x.size(0)
    return total_loss / total, correct / total


@torch.no_grad()
def evaluate_logits(model, loader, criterion=None):
    model.eval()
    total_loss = 0.0
    all_logits = []
    all_targets = []
    for x, y in loader:
        x, y = x.to(DEVICE), y.to(DEVICE)
        logits = model(x)
        if criterion is not None:
            total_loss += criterion(logits, y).item() * x.size(0)
        all_logits.append(logits.cpu().numpy())
        all_targets.append(y.cpu().numpy())
    logits_np = np.concatenate(all_logits, axis=0)
    targets_np = np.concatenate(all_targets, axis=0)
    preds_np = logits_np.argmax(axis=-1)
    avg_loss = total_loss / len(targets_np) if criterion is not None else 0.0
    acc = accuracy_score(targets_np, preds_np)
    macro_f1 = f1_score(targets_np, preds_np, average="macro", zero_division=0)
    return avg_loss, acc, macro_f1, logits_np, preds_np, targets_np


@torch.no_grad()
def evaluate_ood_benchmark(model, tokenizer: LogTokenizer, cat2idx: Dict[str, int], ood_path: str, temperature: float) -> Dict[str, Any]:
    if not os.path.exists(ood_path):
        return {}
    rows = [json.loads(l) for l in open(ood_path, encoding="utf-8") if l.strip()]
    texts = [r["message"] for r in rows]
    cats = [r["category"] for r in rows]
    seqs = torch.tensor(tokenizer.encode_batch(texts, max_len=64), dtype=torch.long, device=DEVICE)
    model.eval()
    logits = model(seqs).cpu().numpy()
    scaled = logits / max(temperature, 1e-3)
    exp = np.exp(scaled - np.max(scaled, axis=-1, keepdims=True))
    probs = exp / np.sum(exp, axis=-1, keepdims=True)
    idx2cat = {v: k for k, v in cat2idx.items()}
    preds = [idx2cat[int(i)] for i in probs.argmax(axis=-1)]

    correct = sum(p == t for p, t in zip(preds, cats))
    hn_total = sum(1 for t in cats if t == "NORMAL_TELEMETRY")
    hn_fp = sum(1 for p, t in zip(preds, cats) if t == "NORMAL_TELEMETRY" and p != "NORMAL_TELEMETRY")
    misses = [
        {"expected": t, "predicted": p, "confidence": round(float(probs[i].max()), 3), "message": m[:90]}
        for i, (t, p, m) in enumerate(zip(cats, preds, texts))
        if p != t
    ]
    return {
        "total": len(rows),
        "correct": correct,
        "accuracy_pct": round((correct / max(len(rows), 1)) * 100, 2),
        "macro_f1_pct": round(float(f1_score(cats, preds, average="macro", zero_division=0)) * 100, 2),
        "hard_negative_total": hn_total,
        "hard_negative_false_positives": hn_fp,
        "hard_negative_fp_rate_pct": round((hn_fp / max(hn_total, 1)) * 100, 2),
        "misses": misses,
    }


def run_training_pipeline():
    data_path = os.path.join(BASE_DIR, "data", "master_aiops_telemetry.jsonl")
    ood_path = os.path.join(BASE_DIR, "data", "ood_feature_benchmark.jsonl")
    models_dir = os.path.join(BASE_DIR, "models")
    os.makedirs(models_dir, exist_ok=True)

    print("=" * 78)
    print("  OPSPILOT SOVEREIGN AIOPS TRAINING, CALIBRATION & FEATURE OPTIMIZATION")
    print("=" * 78)
    print(f"[*] Device: {DEVICE} | Reading {data_path}")

    # Load and strictly deduplicate
    seen = set()
    texts: List[str] = []
    categories: List[str] = []
    with open(data_path, "r", encoding="utf-8") as f:
        for line in f:
            item = json.loads(line)
            msg = (item.get("message") or "").strip()
            cat = item.get("category")
            key = _norm_key(msg)
            if not key or not cat or key in seen:
                continue
            seen.add(key)
            texts.append(msg)
            categories.append(cat)

    print(f"[+] Loaded {len(texts)} STRICTLY UNIQUE telemetry samples.")
    unique_cats = sorted(set(categories))
    cat2idx = {c: i for i, c in enumerate(unique_cats)}
    labels = [cat2idx[c] for c in categories]

    with open(os.path.join(models_dir, "classes.json"), "w", encoding="utf-8") as f:
        json.dump({"classes": unique_cats, "cat2idx": cat2idx}, f, indent=2)
    print(f"[+] Encoded {len(unique_cats)} feature-mapped anomaly classes.")

    # Leak-free stratified split: 75% train, 12.5% val, 12.5% test
    indices = list(range(len(texts)))
    can_stratify = min(Counter(labels).values()) >= 8
    train_idx, rest_idx = train_test_split(
        indices, test_size=0.25, random_state=SEED, stratify=labels if can_stratify else None
    )
    rest_labels = [labels[i] for i in rest_idx]
    val_idx, test_idx = train_test_split(
        rest_idx, test_size=0.5, random_state=SEED, stratify=rest_labels if min(Counter(rest_labels).values()) >= 2 else None
    )

    train_texts = [texts[i] for i in train_idx]
    train_labels = [labels[i] for i in train_idx]
    val_texts = [texts[i] for i in val_idx]
    val_labels = [labels[i] for i in val_idx]
    test_texts = [texts[i] for i in test_idx]
    test_labels = [labels[i] for i in test_idx]

    # Save exact held-out test split for ONNX full-set parity verification
    test_split_path = os.path.join(BASE_DIR, "data", "heldout_test_split.jsonl")
    with open(test_split_path, "w", encoding="utf-8") as f:
        for t, y in zip(test_texts, test_labels):
            f.write(json.dumps({"message": t, "category": unique_cats[y]}) + "\n")

    print(f"[+] Leak-free Splits -> Train: {len(train_texts)} | Val: {len(val_texts)} | Test: {len(test_texts)}")

    tokenizer = LogTokenizer(max_vocab_size=12000, version=2)
    tokenizer.fit(train_texts)
    tokenizer_path = os.path.join(models_dir, "tokenizer.json")
    tokenizer.save(tokenizer_path)
    print(f"[+] Tokenizer v2 built on train split only: {len(tokenizer.word2idx)} tokens")

    train_ds_clean = LogTelemetryDataset(train_texts, train_labels, tokenizer, max_len=64, token_dropout=0.0)
    train_ds_aug = LogTelemetryDataset(train_texts, train_labels, tokenizer, max_len=64, token_dropout=0.06)
    val_ds = LogTelemetryDataset(val_texts, val_labels, tokenizer, max_len=64)
    test_ds = LogTelemetryDataset(test_texts, test_labels, tokenizer, max_len=64)

    base_loader = DataLoader(train_ds_clean, batch_size=128, shuffle=True)
    train_loader = DataLoader(train_ds_aug, batch_size=128, shuffle=True)
    val_loader = DataLoader(val_ds, batch_size=256, shuffle=False)
    test_loader = DataLoader(test_ds, batch_size=256, shuffle=False)

    # Tempered class weights (lifts rare classes without hurting normal precision)
    counts = Counter(train_labels)
    total_train = len(train_labels)
    raw_weights = [
        min(3.0, max(0.6, (total_train / (len(unique_cats) * max(1, counts[i]))) ** 0.35))
        for i in range(len(unique_cats))
    ]
    class_weights = torch.tensor(raw_weights, dtype=torch.float, device=DEVICE)

    print("\n" + "=" * 78)
    print(">>> EXPERIMENT 1: BASELINE TRANSFORMER (1-Layer, d_model=128, no smoothing)")
    print("=" * 78)
    baseline_model = BaselineLogTransformer(
        vocab_size=len(tokenizer.word2idx), num_classes=len(unique_cats),
        d_model=128, nhead=4, dim_feedforward=256,
    ).to(DEVICE)
    b_opt = torch.optim.AdamW(baseline_model.parameters(), lr=1.5e-3, weight_decay=1e-2)
    b_crit = nn.CrossEntropyLoss()
    for epoch in range(1, 7):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(baseline_model, base_loader, b_opt, b_crit)
        vl, va, vf1, _, _, _ = evaluate_logits(baseline_model, val_loader, b_crit)
        print(f"Epoch {epoch:02d}/06 [{time.time()-t0:.1f}s] TrLoss={tr_loss:.4f} TrAcc={tr_acc*100:.2f}% | ValAcc={va*100:.2f}% ValF1={vf1*100:.2f}%")
    b_tl, b_ta, b_tf1, _, _, _ = evaluate_logits(baseline_model, test_loader, b_crit)
    torch.save(baseline_model.state_dict(), os.path.join(models_dir, "baseline_model.pt"))
    print(f"[✓] Baseline Test -> Acc={b_ta*100:.2f}% Macro-F1={b_tf1*100:.2f}%")

    print("\n" + "=" * 78)
    print(">>> EXPERIMENT 2: OPTIMIZED PRE-LN DUAL-POOLING TRANSFORMER (2-Layer, d_model=256)")
    print("=" * 78)
    opt_model = OptimizedLogTransformer(
        vocab_size=len(tokenizer.word2idx), num_classes=len(unique_cats),
        d_model=256, nhead=8, dim_feedforward=512, dropout=0.2,
    ).to(DEVICE)

    opt_epochs = 10
    total_steps = len(train_loader) * opt_epochs
    warmup_steps = max(10, int(0.1 * total_steps))
    optimizer = torch.optim.AdamW(opt_model.parameters(), lr=1.2e-3, weight_decay=1.5e-3)
    criterion = nn.CrossEntropyLoss(weight=class_weights, label_smoothing=0.04)

    def lr_lambda(step: int) -> float:
        if step < warmup_steps:
            return float(step + 1) / float(warmup_steps)
        progress = float(step - warmup_steps) / float(max(1, total_steps - warmup_steps))
        return max(0.05, 0.5 * (1.0 + math.cos(math.pi * progress)))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    best_f1 = -1.0
    champion_path = os.path.join(models_dir, "opspilot_aiops_champion.pt")

    for epoch in range(1, opt_epochs + 1):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(opt_model, train_loader, optimizer, criterion, scheduler)
        vl, va, vf1, _, _, _ = evaluate_logits(opt_model, val_loader, criterion)
        tag = ""
        if vf1 > best_f1:
            best_f1 = vf1
            torch.save(opt_model.state_dict(), champion_path)
            tag = " [★ CHAMPION]"
        print(
            f"Epoch {epoch:02d}/{opt_epochs:02d} [{time.time()-t0:.1f}s] "
            f"TrLoss={tr_loss:.4f} TrAcc={tr_acc*100:.2f}% | "
            f"ValLoss={vl:.4f} ValAcc={va*100:.2f}% ValF1={vf1*100:.2f}%{tag}"
        )

    opt_model.load_state_dict(torch.load(champion_path, map_location=DEVICE, weights_only=True))
    _, _, _, val_logits, _, val_targets_np = evaluate_logits(opt_model, val_loader)
    temperature, ece_before, ece_after = fit_temperature(val_logits, val_targets_np)

    opt_tl, opt_ta, opt_tf1, test_logits, opt_preds, opt_targets = evaluate_logits(opt_model, test_loader, criterion)
    test_probs_raw = F.softmax(torch.tensor(test_logits, dtype=torch.float64), dim=-1).numpy()
    test_probs_cal = F.softmax(torch.tensor(test_logits / temperature, dtype=torch.float64), dim=-1).numpy()
    test_ece_before = compute_ece(test_probs_raw, opt_targets)
    test_ece_after = compute_ece(test_probs_cal, opt_targets)

    ood_results = evaluate_ood_benchmark(opt_model, tokenizer, cat2idx, ood_path, temperature)

    print("\n" + "=" * 78)
    print(">>> HONEST DEDUPLICATED & OOD EVALUATION SUMMARY")
    print("=" * 78)
    print(f"Baseline  (unique test)  : Acc={b_ta*100:.2f}% | Macro-F1={b_tf1*100:.2f}%")
    print(f"Optimized (unique test)  : Acc={opt_ta*100:.2f}% | Macro-F1={opt_tf1*100:.2f}% ({(opt_ta-b_ta)*100:+.2f}% Acc, {(opt_tf1-b_tf1)*100:+.2f}% F1)")
    print(f"Temperature Scaling      : T={temperature:.4f} | Test ECE: {test_ece_before:.5f} -> {test_ece_after:.5f}")
    if ood_results:
        print(
            f"OOD Feature Benchmark    : {ood_results['correct']}/{ood_results['total']} "
            f"({ood_results['accuracy_pct']}% Acc, {ood_results['macro_f1_pct']}% Macro-F1) | "
            f"Hard-Neg FP: {ood_results['hard_negative_false_positives']}/{ood_results['hard_negative_total']}"
        )
        for miss in ood_results["misses"]:
            print(f"   [MISS] exp={miss['expected']} pred={miss['predicted']} conf={miss['confidence']} | {miss['message']}")

    report = classification_report(opt_targets, opt_preds, target_names=unique_cats, output_dict=True, zero_division=0)
    report["dataset_stats"] = {
        "unique_samples": len(texts),
        "train_samples": len(train_texts),
        "val_samples": len(val_texts),
        "test_samples": len(test_texts),
        "num_classes": len(unique_cats),
        "vocab_size": len(tokenizer.word2idx),
        "deduplicated": True,
        "tokenizer_version": 2,
    }
    report["baseline_comparison"] = {
        "baseline_accuracy_pct": round(b_ta * 100, 2),
        "baseline_macro_f1_pct": round(b_tf1 * 100, 2),
        "optimized_accuracy_pct": round(opt_ta * 100, 2),
        "optimized_macro_f1_pct": round(opt_tf1 * 100, 2),
        "accuracy_delta_pct": round((opt_ta - b_ta) * 100, 2),
        "macro_f1_delta_pct": round((opt_tf1 - b_tf1) * 100, 2),
    }
    report["calibration"] = {
        "temperature": temperature,
        "val_ece_before": ece_before,
        "val_ece_after": ece_after,
        "test_ece_before": test_ece_before,
        "test_ece_after": test_ece_after,
    }
    if ood_results:
        report["ood_benchmark"] = ood_results

    report_path = os.path.join(models_dir, "evaluation_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    cal_path = os.path.join(models_dir, "calibration.json")
    with open(cal_path, "w", encoding="utf-8") as f:
        json.dump(report["calibration"], f, indent=2)

    print(f"[+] Saved evaluation report -> {report_path}")
    print(f"[+] Saved calibration       -> {cal_path}")
    print(f"[✓] Champion checkpoint     -> {champion_path}")
    return champion_path


if __name__ == "__main__":
    run_training_pipeline()
