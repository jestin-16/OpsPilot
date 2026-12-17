#!/usr/bin/env python3
"""
OpsPilot Sovereign Remediation Sequence Generator
Trains a Neural Sequence-to-Sequence Transformer model for generating
contextual Root Cause Analyses and 3-Step Prescriptive Remediation Plans.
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
                torch.tensor(tgt_tok.encode(tgt_text, max_len=80, add_bos_eos=True), dtype=torch.long),
            )
            for src_text, tgt_text in pairs
        ]

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        return self.samples[idx]


def train_remediation_model(epochs: int = 6):
    dataset_path = os.path.join(BASE_DIR, "data", "opspilot_aiops_dataset.jsonl")
    models_dir = os.path.join(BASE_DIR, "models")
    os.makedirs(models_dir, exist_ok=True)

    print("\n" + "=" * 75)
    print(">>> TRAINING MODEL 2: NEURAL PRESCRIPTIVE REMEDIATION GENERATOR")
    print("=" * 75)

    if not os.path.exists(dataset_path):
        print(f"[!] Dataset not found at {dataset_path}")
        return None

    pairs = []
    with open(dataset_path, "r", encoding="utf-8") as f:
        for line in f:
            item = json.loads(line)
            ctx = item["input_context"]
            first_msg = ctx["errorLogs"][0]["message"] if ctx["errorLogs"] else "Service error"
            src = f"Anomaly: {item['domain']} | Service: {ctx['projectName']} | Error: {first_msg[:60]}"
            tgt = item["expected_response"]["suggestedRemediation"]
            pairs.append((src, tgt))

    print(f"[+] Loaded {len(pairs)} incident-remediation training pairs.")

    src_tok = SeqTokenizer(max_vocab=3000)
    tgt_tok = SeqTokenizer(max_vocab=5000)
    src_tok.fit([p[0] for p in pairs])
    tgt_tok.fit([p[1] for p in pairs])

    with open(os.path.join(models_dir, "remediation_src_tok.json"), "w", encoding="utf-8") as f:
        json.dump(src_tok.word2idx, f)
    with open(os.path.join(models_dir, "remediation_tgt_tok.json"), "w", encoding="utf-8") as f:
        json.dump(tgt_tok.word2idx, f)

    dataset = SeqDataset(pairs, src_tok, tgt_tok)
    loader = DataLoader(dataset, batch_size=32, shuffle=True)

    model = AIOpsSeq2SeqTransformer(
        src_vocab=len(src_tok.word2idx),
        tgt_vocab=len(tgt_tok.word2idx),
        d_model=128,
        nhead=4,
        num_layers=2,
    ).to(DEVICE)

    optimizer = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=1e-3)
    criterion = nn.CrossEntropyLoss(ignore_index=0)

    for epoch in range(1, epochs + 1):
        t0 = time.time()
        model.train()
        total_loss = 0.0
        for src, tgt in loader:
            src, tgt = src.to(DEVICE), tgt.to(DEVICE)
            tgt_input = tgt[:, :-1]
            tgt_target = tgt[:, 1:]

            optimizer.zero_grad()
            logits = model(src, tgt_input)
            loss = criterion(logits.reshape(-1, logits.size(-1)), tgt_target.reshape(-1))
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            total_loss += loss.item()

        avg_loss = total_loss / max(len(loader), 1)
        perplexity = math.exp(min(avg_loss, 20))
        print(f"Epoch {epoch:02d}/{epochs:02d} [{time.time()-t0:.1f}s] - Remediation Loss: {avg_loss:.4f}, Perplexity: {perplexity:.2f}")

    save_path = os.path.join(models_dir, "opspilot_remediation_generator.pt")
    torch.save(model.state_dict(), save_path)
    print(f"[✓] Remediation Model Saved to {save_path}")
    print("=" * 75)
    return save_path


if __name__ == "__main__":
    train_remediation_model()
