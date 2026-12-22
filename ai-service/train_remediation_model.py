#!/usr/bin/env python3
"""
OpsPilot Sovereign Remediation Sequence Generator
Trains the Pre-LN Seq2Seq Transformer across ALL 22 OpsPilot feature domains
with a proper stratified train/validation split, early stopping, and clean decoding report.
"""

import os
import json
import math
import random
import time
from typing import List, Tuple

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from sklearn.model_selection import train_test_split

from model_def import SeqTokenizer, AIOpsSeq2SeqTransformer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")


class SeqDataset(Dataset):
    def __init__(self, pairs: List[Tuple[str, str]], src_tok: SeqTokenizer, tgt_tok: SeqTokenizer):
        self.samples = [
            (
                torch.tensor(src_tok.encode(src_text, max_len=48, add_bos_eos=False), dtype=torch.long),
                torch.tensor(tgt_tok.encode(tgt_text, max_len=110, add_bos_eos=True), dtype=torch.long),
            )
            for src_text, tgt_text in pairs
        ]

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        return self.samples[idx]


@torch.no_grad()
def _eval_loss(model, loader, criterion) -> float:
    model.eval()
    total = 0.0
    batches = 0
    for src, tgt in loader:
        src, tgt = src.to(DEVICE), tgt.to(DEVICE)
        logits = model(src, tgt[:, :-1])
        loss = criterion(logits.reshape(-1, logits.size(-1)), tgt[:, 1:].reshape(-1))
        total += loss.item()
        batches += 1
    return total / max(batches, 1)


def train_remediation_model(epochs: int = 10):
    dataset_path = os.path.join(BASE_DIR, "data", "opspilot_aiops_dataset.jsonl")
    models_dir = os.path.join(BASE_DIR, "models")
    os.makedirs(models_dir, exist_ok=True)

    print("\n" + "=" * 78)
    print(">>> TRAINING MODEL 2: 22-DOMAIN PRESCRIPTIVE REMEDIATION GENERATOR")
    print("=" * 78)

    if not os.path.exists(dataset_path):
        print(f"[!] Dataset not found at {dataset_path}")
        return None

    pairs: List[Tuple[str, str]] = []
    domains: List[str] = []
    with open(dataset_path, "r", encoding="utf-8") as f:
        for line in f:
            item = json.loads(line)
            ctx = item["input_context"]
            first_msg = ctx["errorLogs"][0]["message"] if ctx["errorLogs"] else "Service error"
            src = f"Anomaly: {item['domain']} | Service: {ctx['projectName']} | Error: {first_msg[:70]}"
            tgt = item["expected_response"]["suggestedRemediation"]
            pairs.append((src, tgt))
            domains.append(item["domain"])

    print(f"[+] Loaded {len(pairs)} remediation pairs across {len(set(domains))} feature domains.")

    train_idx, val_idx = train_test_split(
        list(range(len(pairs))), test_size=0.15, random_state=SEED, stratify=domains
    )
    train_pairs = [pairs[i] for i in train_idx]
    val_pairs = [pairs[i] for i in val_idx]

    src_tok = SeqTokenizer(max_vocab=4000)
    tgt_tok = SeqTokenizer(max_vocab=6000)
    src_tok.fit([p[0] for p in train_pairs])
    tgt_tok.fit([p[1] for p in train_pairs])

    with open(os.path.join(models_dir, "remediation_src_tok.json"), "w", encoding="utf-8") as f:
        json.dump(src_tok.word2idx, f)
    with open(os.path.join(models_dir, "remediation_tgt_tok.json"), "w", encoding="utf-8") as f:
        json.dump(tgt_tok.word2idx, f)

    train_loader = DataLoader(SeqDataset(train_pairs, src_tok, tgt_tok), batch_size=64, shuffle=True)
    val_loader = DataLoader(SeqDataset(val_pairs, src_tok, tgt_tok), batch_size=64, shuffle=False)

    model = AIOpsSeq2SeqTransformer(
        src_vocab=len(src_tok.word2idx),
        tgt_vocab=len(tgt_tok.word2idx),
        d_model=128,
        nhead=4,
        num_layers=2,
    ).to(DEVICE)

    optimizer = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-3)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(ignore_index=0)

    best_val_loss = float("inf")
    save_path = os.path.join(models_dir, "opspilot_remediation_generator.pt")

    for epoch in range(1, epochs + 1):
        t0 = time.time()
        model.train()
        total_loss = 0.0
        for src, tgt in train_loader:
            src, tgt = src.to(DEVICE), tgt.to(DEVICE)
            optimizer.zero_grad()
            logits = model(src, tgt[:, :-1])
            loss = criterion(logits.reshape(-1, logits.size(-1)), tgt[:, 1:].reshape(-1))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            total_loss += loss.item()
        scheduler.step()

        train_loss = total_loss / max(len(train_loader), 1)
        val_loss = _eval_loss(model, val_loader, criterion)
        tag = ""
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            torch.save(model.state_dict(), save_path)
            tag = " [★ BEST]"
        print(
            f"Epoch {epoch:02d}/{epochs:02d} [{time.time()-t0:.1f}s] - "
            f"TrLoss={train_loss:.4f} | ValLoss={val_loss:.4f} (PPL={math.exp(min(val_loss, 20)):.2f}){tag}"
        )

    report = {
        "domains": len(set(domains)),
        "domain_list": sorted(set(domains)),
        "train_pairs": len(train_pairs),
        "val_pairs": len(val_pairs),
        "src_vocab": len(src_tok.word2idx),
        "tgt_vocab": len(tgt_tok.word2idx),
        "best_val_loss": round(best_val_loss, 4),
        "best_val_perplexity": round(math.exp(min(best_val_loss, 20)), 2),
    }
    report_path = os.path.join(models_dir, "remediation_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"[✓] Remediation Model Saved -> {save_path} (best ValLoss={best_val_loss:.4f})")
    return save_path


if __name__ == "__main__":
    train_remediation_model()
