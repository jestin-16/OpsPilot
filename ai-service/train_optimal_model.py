#!/usr/bin/env python3
"""
OpsPilot Sovereign AIOps Neural Training & Iterative Optimization Pipeline
Builds, trains, evaluates, optimizes, and selects the champion model on 32,000+ real production logs.
"""

import os
import re
import json
import time
import math
import random
from typing import List, Dict, Tuple, Any
from collections import Counter

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import Dataset, DataLoader
from sklearn.metrics import classification_report, f1_score, accuracy_score, precision_recall_fscore_support

# Deterministic reproducibility
SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
if torch.cuda.is_available():
    torch.cuda.manual_seed_all(SEED)

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# ---------------------------------------------------------------------------
# 1. TOKENIZER & VOCABULARY
# ---------------------------------------------------------------------------
class LogTokenizer:
    def __init__(self, max_vocab_size: int = 15000):
        self.max_vocab_size = max_vocab_size
        self.word2idx = {"<PAD>": 0, "<UNK>": 1, "<CLS>": 2, "<SEP>": 3}
        self.idx2word = {0: "<PAD>", 1: "<UNK>", 2: "<CLS>", 3: "<SEP>"}
        
    def _tokenize_text(self, text: str) -> List[str]:
        # Clean timestamps, IPs, hex numbers while preserving operational keywords
        text = text.lower()
        text = re.sub(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", "<IP>", text)
        text = re.sub(r"0x[0-9a-fA-F]+", "<HEX>", text)
        text = re.sub(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?", "<TIME>", text)
        tokens = re.findall(r"[a-zA-Z_][a-zA-Z0-9_\.]*|<[A-Z]+>|[\-\:\/]", text)
        return tokens

    def fit(self, texts: List[str]):
        counter = Counter()
        for t in texts:
            counter.update(self._tokenize_text(t))
            
        most_common = counter.most_common(self.max_vocab_size - len(self.word2idx))
        for word, _ in most_common:
            idx = len(self.word2idx)
            self.word2idx[word] = idx
            self.idx2word[idx] = word
            
    def encode(self, text: str, max_len: int = 64) -> List[int]:
        tokens = self._tokenize_text(text)
        ids = [self.word2idx.get("<CLS>")]
        for tok in tokens[:max_len - 2]:
            ids.append(self.word2idx.get(tok, self.word2idx["<UNK>"]))
        ids.append(self.word2idx.get("<SEP>"))
        if len(ids) < max_len:
            ids += [self.word2idx["<PAD>"]] * (max_len - len(ids))
        return ids[:max_len]

    def save(self, filepath: str):
        with open(filepath, "w", encoding="utf-8") as f:
            json.dump({"word2idx": self.word2idx, "max_vocab_size": self.max_vocab_size}, f)
            
    @classmethod
    def load(cls, filepath: str) -> "LogTokenizer":
        with open(filepath, "r", encoding="utf-8") as f:
            data = json.load(f)
        tok = cls(max_vocab_size=data["max_vocab_size"])
        tok.word2idx = data["word2idx"]
        tok.idx2word = {int(v): k for k, v in tok.word2idx.items()}
        return tok

# ---------------------------------------------------------------------------
# 2. PYTORCH DATASET
# ---------------------------------------------------------------------------
class LogTelemetryDataset(Dataset):
    def __init__(self, texts: List[str], labels: List[int], tokenizer: LogTokenizer, max_len: int = 64):
        self.texts = texts
        self.labels = labels
        self.tokenizer = tokenizer
        self.max_len = max_len
        
    def __len__(self):
        return len(self.texts)
        
    def __getitem__(self, idx):
        seq = self.tokenizer.encode(self.texts[idx], max_len=self.max_len)
        return torch.tensor(seq, dtype=torch.long), torch.tensor(self.labels[idx], dtype=torch.long)

# ---------------------------------------------------------------------------
# 3. NEURAL ARCHITECTURES
# ---------------------------------------------------------------------------
class PositionalEncoding(nn.Module):
    def __init__(self, d_model: int, max_len: int = 256):
        super().__init__()
        pe = torch.zeros(max_len, d_model)
        position = torch.arange(0, max_len, dtype=torch.float).unsqueeze(1)
        div_term = torch.exp(torch.arange(0, d_model, 2).float() * (-math.log(10000.0) / d_model))
        pe[:, 0::2] = torch.sin(position * div_term)
        pe[:, 1::2] = torch.cos(position * div_term)
        self.register_buffer('pe', pe.unsqueeze(0))

    def forward(self, x):
        return x + self.pe[:, :x.size(1)]

# Baseline Architecture: Single-layer Self-Attention Encoder
class BaselineLogTransformer(nn.Module):
    def __init__(self, vocab_size: int, num_classes: int, d_model: int = 128, nhead: int = 4, dim_feedforward: int = 256):
        super().__init__()
        self.embedding = nn.Embedding(vocab_size, d_model, padding_idx=0)
        self.pos_encoder = PositionalEncoding(d_model)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=d_model, nhead=nhead, dim_feedforward=dim_feedforward, dropout=0.1, batch_first=True
        )
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=1)
        self.fc = nn.Linear(d_model, num_classes)

    def forward(self, x):
        padding_mask = (x == 0)
        out = self.embedding(x)
        out = self.pos_encoder(out)
        out = self.transformer(out, src_key_padding_mask=padding_mask)
        # Mean pooling ignoring padding
        mask = (~padding_mask).unsqueeze(-1).float()
        pooled = (out * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
        logits = self.fc(pooled)
        return logits

# Optimized Architecture: Deeper Multi-Head Transformer with Residual Fusion Pooling
class OptimizedLogTransformer(nn.Module):
    def __init__(self, vocab_size: int, num_classes: int, d_model: int = 256, nhead: int = 8, dim_feedforward: int = 512, dropout: float = 0.25):
        super().__init__()
        self.embedding = nn.Embedding(vocab_size, d_model, padding_idx=0)
        self.pos_encoder = PositionalEncoding(d_model)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=d_model, nhead=nhead, dim_feedforward=dim_feedforward, dropout=dropout, activation="gelu", batch_first=True
        )
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=2)
        
        # Dual-Pooling Fusion (Mean + Max)
        self.layer_norm = nn.LayerNorm(d_model * 2)
        self.dropout = nn.Dropout(dropout)
        self.classifier = nn.Sequential(
            nn.Linear(d_model * 2, d_model),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model, num_classes)
        )

    def forward(self, x):
        padding_mask = (x == 0)
        out = self.embedding(x)
        out = self.pos_encoder(out)
        out = self.transformer(out, src_key_padding_mask=padding_mask)
        
        mask = (~padding_mask).unsqueeze(-1).float()
        mean_pooled = (out * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
        
        out_masked = out.masked_fill(padding_mask.unsqueeze(-1), -1e9)
        max_pooled = out_masked.max(dim=1)[0]
        
        fused = torch.cat([mean_pooled, max_pooled], dim=-1)
        fused = self.layer_norm(fused)
        fused = self.dropout(fused)
        logits = self.classifier(fused)
        return logits

# ---------------------------------------------------------------------------
# 4. TRAINING & EVALUATION FUNCTIONS
# ---------------------------------------------------------------------------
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

# ---------------------------------------------------------------------------
# 5. MAIN TRAINING PIPELINE & ITERATIVE EXPERIMENTS
# ---------------------------------------------------------------------------
def run_training_pipeline():
    data_path = "ai-service/data/master_aiops_telemetry.jsonl"
    models_dir = "ai-service/models"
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
    
    # Encode unique categories
    unique_cats = sorted(list(set(categories)))
    cat2idx = {c: i for i, c in enumerate(unique_cats)}
    idx2cat = {i: c for i, c in enumerate(unique_cats)}
    labels = [cat2idx[c] for c in categories]
    
    with open(os.path.join(models_dir, "classes.json"), "w", encoding="utf-8") as f:
        json.dump({"classes": unique_cats, "cat2idx": cat2idx}, f, indent=2)
        
    print(f"[+] Encoded {len(unique_cats)} anomaly and failure classes.")
    
    # Split: 80% train, 10% val, 10% test
    indices = list(range(len(texts)))
    random.shuffle(indices)
    
    n_train = int(len(texts) * 0.8)
    n_val = int(len(texts) * 0.1)
    
    train_idx = indices[:n_train]
    val_idx = indices[n_train:n_train + n_val]
    test_idx = indices[n_train + n_val:]
    
    train_texts = [texts[i] for i in train_idx]
    train_labels = [labels[i] for i in train_idx]
    
    val_texts = [texts[i] for i in val_idx]
    val_labels = [labels[i] for i in val_idx]
    
    test_texts = [texts[i] for i in test_idx]
    test_labels = [labels[i] for i in test_idx]
    
    print(f"[+] Splits: Train={len(train_texts)}, Validation={len(val_texts)}, Test={len(test_texts)}")
    
    # Build & save Tokenizer
    tokenizer = LogTokenizer(max_vocab_size=12000)
    print("[*] Building vocabulary from training split...")
    tokenizer.fit(train_texts)
    tokenizer_path = os.path.join(models_dir, "tokenizer.json")
    tokenizer.save(tokenizer_path)
    print(f"[+] Vocabulary built: {len(tokenizer.word2idx)} tokens. Saved to {tokenizer_path}")
    
    # DataLoaders
    train_dataset = LogTelemetryDataset(train_texts, train_labels, tokenizer, max_len=64)
    val_dataset = LogTelemetryDataset(val_texts, val_labels, tokenizer, max_len=64)
    test_dataset = LogTelemetryDataset(test_texts, test_labels, tokenizer, max_len=64)
    
    train_loader = DataLoader(train_dataset, batch_size=128, shuffle=True)
    val_loader = DataLoader(val_dataset, batch_size=128, shuffle=False)
    test_loader = DataLoader(test_dataset, batch_size=128, shuffle=False)
    
    # -----------------------------------------------------------------------
    # EXPERIMENT 1: BASELINE MODEL
    # -----------------------------------------------------------------------
    print("\n" + "=" * 75)
    print(">>> EXPERIMENT 1: BASELINE NEURAL TRANSFORMER (1-Layer, d_model=128)")
    print("=" * 75)
    
    baseline_model = BaselineLogTransformer(
        vocab_size=len(tokenizer.word2idx),
        num_classes=len(unique_cats),
        d_model=128,
        nhead=4,
        dim_feedforward=256
    ).to(DEVICE)
    
    optimizer = torch.optim.AdamW(baseline_model.parameters(), lr=1e-3, weight_decay=1e-2)
    criterion = nn.CrossEntropyLoss()
    
    baseline_epochs = 4
    for epoch in range(1, baseline_epochs + 1):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(baseline_model, train_loader, optimizer, criterion)
        val_loss, val_acc, val_f1, _, _ = evaluate(baseline_model, val_loader, criterion)
        print(f"Epoch {epoch:02d}/{baseline_epochs:02d} [{time.time()-t0:.1f}s] - Train Loss: {tr_loss:.4f}, Train Acc: {tr_acc*100:.2f}% | Val Loss: {val_loss:.4f}, Val Acc: {val_acc*100:.2f}%, Val F1: {val_f1*100:.2f}%")
        
    base_test_loss, base_test_acc, base_test_f1, base_preds, _ = evaluate(baseline_model, test_loader, criterion)
    print(f"\n[✓] Baseline Test Results -> Acc: {base_test_acc*100:.2f}%, Macro-F1: {base_test_f1*100:.2f}%, Loss: {base_test_loss:.4f}")
    torch.save(baseline_model.state_dict(), os.path.join(models_dir, "baseline_model.pt"))

    # -----------------------------------------------------------------------
    # EXPERIMENT 2: OPTIMIZED CHAMPION MODEL
    # -----------------------------------------------------------------------
    print("\n" + "=" * 75)
    print(">>> EXPERIMENT 2: OPTIMIZED DUAL-POOLING TRANSFORMER (2-Layer, d_model=256, Fusion Pool)")
    print("=" * 75)
    
    optimized_model = OptimizedLogTransformer(
        vocab_size=len(tokenizer.word2idx),
        num_classes=len(unique_cats),
        d_model=256,
        nhead=8,
        dim_feedforward=512,
        dropout=0.2
    ).to(DEVICE)
    
    opt_optimizer = torch.optim.AdamW(optimized_model.parameters(), lr=8e-4, weight_decay=1e-3)
    opt_criterion = nn.CrossEntropyLoss(label_smoothing=0.08)
    opt_scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(opt_optimizer, T_max=len(train_loader) * 5)
    
    best_f1 = 0.0
    champion_path = os.path.join(models_dir, "opspilot_aiops_champion.pt")
    
    opt_epochs = 5
    for epoch in range(1, opt_epochs + 1):
        t0 = time.time()
        tr_loss, tr_acc = train_epoch(optimized_model, train_loader, opt_optimizer, opt_criterion, opt_scheduler)
        val_loss, val_acc, val_f1, _, _ = evaluate(optimized_model, val_loader, opt_criterion)
        
        improved = ""
        if val_f1 > best_f1:
            best_f1 = val_f1
            torch.save(optimized_model.state_dict(), champion_path)
            improved = " [★ CHAMPION CHECKPOINT SAVED]"
            
        print(f"Epoch {epoch:02d}/{opt_epochs:02d} [{time.time()-t0:.1f}s] - Train Loss: {tr_loss:.4f}, Train Acc: {tr_acc*100:.2f}% | Val Loss: {val_loss:.4f}, Val Acc: {val_acc*100:.2f}%, Val F1: {val_f1*100:.2f}%{improved}")
        
    # Load champion weights for final test evaluation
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
    
    # Detailed classification report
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
