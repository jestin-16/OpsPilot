#!/usr/bin/env python3
"""
OpsPilot Sovereign AIOps Neural Training & Iterative Optimization Pipeline
Builds, trains, evaluates, optimizes, and selects the champion model on multi-domain production telemetry.
"""

import os
import json
import time
import random
from collections import Counter
from typing import List

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from sklearn.metrics import classification_report, f1_score, accuracy_score
from sklearn.model_selection import train_test_split

from model_def import LogTokenizer, BaselineLogTransformer, OptimizedLogTransformer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Deterministic reproducibility
SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
if torch.cuda.is_available():
    torch.cuda.manual_seed_all(SEED)

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")


class LogTelemetryDataset(Dataset):
    def __init__(self, texts: List[str], labels: List[int], tokenizer: LogTokenizer, max_len: int = 64):
        self.samples = [
            (torch.tensor(tokenizer.encode(t, max_len=max_len), dtype=torch.long), torch.tensor(y, dtype=torch.long))
            for t, y in zip(texts, labels)
        ]

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        return self.samples[idx]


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
def evaluate(model, loader, criterion):
    model.eval()
    total_loss = 0.0
    all_preds = []
    all_targets = []
    for x, y in loader:
        x, y = x.to(DEVICE), y.to(DEVICE)
        logits = model(x)
        loss = criterion(logits, y)
        total_loss += loss.item() * x.size(0)
        preds = logits.argmax(dim=-1).cpu().numpy()
        all_preds.extend(preds)
        all_targets.extend(y.cpu().numpy())

    avg_loss = total_loss / len(all_targets)
    acc = accuracy_score(all_targets, all_preds)
    macro_f1 = f1_score(all_targets, all_preds, average="macro", zero_division=0)
    return avg_loss, acc, macro_f1, all_preds, all_targets


def run_training_pipeline():
    data_path = os.path.join(BASE_DIR, "data", "master_aiops_telemetry.jsonl")
    models_dir = os.path.join(BASE_DIR, "models")
    os.makedirs(models_dir, exist_ok=True)

    print("=" * 75)
    print("       OPSPILOT SOVEREIGN AIOPS ITERATIVE MODEL TRAINING PIPELINE")
    print("=" * 75)
    print(f"[*] Compute Target Device: {DEVICE}")
    print(f"[*] Reading Unified Master Dataset from {data_path}...")

    texts = []
    categories = []
    with open(data_path, "r", encoding="utf-8") as f:
        for line in f:
            item = json.loads(line)
            texts.append(item["message"])
            categories.append(item["category"])

    print(f"[+] Loaded {len(texts)} real telemetry samples.")

    unique_cats = sorted(list(set(categories)))
    cat2idx = {c: i for i, c in enumerate(unique_cats)}
    labels = [cat2idx[c] for c in categories]

    with open(os.path.join(models_dir, "classes.json"), "w", encoding="utf-8") as f:
        json.dump({"classes": unique_cats, "cat2idx": cat2idx}, f, indent=2)

    print(f"[+] Encoded {len(unique_cats)} anomaly and failure classes.")

    # Stratified split: 80% train, 10% val, 10% test
    indices = list(range(len(texts)))
    can_stratify = min(Counter(labels).values()) >= 5
    train_idx, rest_idx = train_test_split(
        indices, test_size=0.2, random_state=SEED, stratify=labels if can_stratify else None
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

    print(f"[+] Stratified Splits: Train={len(train_texts)}, Validation={len(val_texts)}, Test={len(test_texts)}")

    tokenizer = LogTokenizer(max_vocab_size=12000)
    print("[*] Building vocabulary from training split...")
    tokenizer.fit(train_texts)
    tokenizer_path = os.path.join(models_dir, "tokenizer.json")
    tokenizer.save(tokenizer_path)
    print(f"[+] Vocabulary built: {len(tokenizer.word2idx)} tokens. Saved to {tokenizer_path}")

    train_dataset = LogTelemetryDataset(train_texts, train_labels, tokenizer, max_len=64)
    val_dataset = LogTelemetryDataset(val_texts, val_labels, tokenizer, max_len=64)
    test_dataset = LogTelemetryDataset(test_texts, test_labels, tokenizer, max_len=64)

    train_loader = DataLoader(train_dataset, batch_size=256, shuffle=True)
    val_loader = DataLoader(val_dataset, batch_size=256, shuffle=False)
    test_loader = DataLoader(test_dataset, batch_size=256, shuffle=False)

    # Tempered inverse-sqrt class weights to lift rare categories cleanly
    counts = Counter(train_labels)
    total_train = len(train_labels)
    raw_weights = [
        min(4.0, max(0.5, (total_train / (len(unique_cats) * max(1, counts[i]))) ** 0.4))
        for i in range(len(unique_cats))
    ]
    class_weights = torch.tensor(raw_weights, dtype=torch.float, device=DEVICE)

    print("\n" + "=" * 75)
    print(">>> EXPERIMENT 1: BASELINE NEURAL TRANSFORMER (1-Layer, d_model=128)")
    print("=" * 75)

    baseline_model = BaselineLogTransformer(
        vocab_size=len(tokenizer.word2idx),
        num_classes=len(unique_cats),
        d_model=128,
        nhead=4,
        dim_feedforward=256,
    ).to(DEVICE)

    optimizer = torch.optim.AdamW(baseline_model.parameters(), lr=1e-3, weight_decay=1e-2)
    criterion = nn.CrossEntropyLoss()

    baseline_epochs = 4
    for epoch in range(1, baseline_epochs + 1):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(baseline_model, train_loader, optimizer, criterion)
        val_loss, val_acc, val_f1, _, _ = evaluate(baseline_model, val_loader, criterion)
        print(
            f"Epoch {epoch:02d}/{baseline_epochs:02d} [{time.time()-t0:.1f}s] - "
            f"Train Loss: {tr_loss:.4f}, Train Acc: {tr_acc*100:.2f}% | "
            f"Val Loss: {val_loss:.4f}, Val Acc: {val_acc*100:.2f}%, Val F1: {val_f1*100:.2f}%"
        )

    base_test_loss, base_test_acc, base_test_f1, _, _ = evaluate(baseline_model, test_loader, criterion)
    print(f"\n[✓] Baseline Test Results -> Acc: {base_test_acc*100:.2f}%, Macro-F1: {base_test_f1*100:.2f}%, Loss: {base_test_loss:.4f}")
    torch.save(baseline_model.state_dict(), os.path.join(models_dir, "baseline_model.pt"))

    print("\n" + "=" * 75)
    print(">>> EXPERIMENT 2: OPTIMIZED DUAL-POOLING TRANSFORMER (2-Layer, d_model=256, Class-Balanced)")
    print("=" * 75)

    optimized_model = OptimizedLogTransformer(
        vocab_size=len(tokenizer.word2idx),
        num_classes=len(unique_cats),
        d_model=256,
        nhead=8,
        dim_feedforward=512,
        dropout=0.2,
    ).to(DEVICE)

    opt_epochs = 4
    opt_optimizer = torch.optim.AdamW(optimized_model.parameters(), lr=1e-3, weight_decay=1e-3)
    opt_criterion = nn.CrossEntropyLoss(weight=class_weights)
    opt_scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(opt_optimizer, T_max=len(train_loader) * opt_epochs)

    best_f1 = 0.0
    champion_path = os.path.join(models_dir, "opspilot_aiops_champion.pt")

    for epoch in range(1, opt_epochs + 1):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(optimized_model, train_loader, opt_optimizer, opt_criterion, opt_scheduler)
        val_loss, val_acc, val_f1, _, _ = evaluate(optimized_model, val_loader, opt_criterion)

        improved = ""
        if val_f1 > best_f1:
            best_f1 = val_f1
            torch.save(optimized_model.state_dict(), champion_path)
            improved = " [★ CHAMPION CHECKPOINT SAVED]"

        print(
            f"Epoch {epoch:02d}/{opt_epochs:02d} [{time.time()-t0:.1f}s] - "
            f"Train Loss: {tr_loss:.4f}, Train Acc: {tr_acc*100:.2f}% | "
            f"Val Loss: {val_loss:.4f}, Val Acc: {val_acc*100:.2f}%, Val F1: {val_f1*100:.2f}%{improved}"
        )

    optimized_model.load_state_dict(torch.load(champion_path, map_location=DEVICE))
    opt_test_loss, opt_test_acc, opt_test_f1, opt_preds, opt_targets = evaluate(optimized_model, test_loader, opt_criterion)

    print("\n" + "=" * 75)
    print(">>> MODEL COMPARISON & OPTIMIZATION EVALUATION")
    print("=" * 75)
    print(f"Baseline Model Accuracy  : {base_test_acc * 100:.2f}% | Macro-F1: {base_test_f1 * 100:.2f}%")
    print(f"Optimized Model Accuracy : {opt_test_acc * 100:.2f}% | Macro-F1: {opt_test_f1 * 100:.2f}%")
    acc_diff = (opt_test_acc - base_test_acc) * 100
    f1_diff = (opt_test_f1 - base_test_f1) * 100
    print(f"Improvement Delta        : Acc: {acc_diff:+.2f}%, F1: {f1_diff:+.2f}%")

    report = classification_report(opt_targets, opt_preds, target_names=unique_cats, output_dict=True, zero_division=0)
    report_path = os.path.join(models_dir, "evaluation_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"[+] Full classification evaluation saved to {report_path}")
    print(f"[✓] CHAMPION MODEL PREPARED FOR LIVE PRODUCTION SERVING: {champion_path}")
    print("=" * 75)

    return champion_path


if __name__ == "__main__":
    run_training_pipeline()
