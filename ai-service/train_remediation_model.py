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
from typing import List, Dict, Tuple
from collections import Counter

import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader

SEED = 42
random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)
DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# Simple subword/character-aware sequence tokenizer
class SeqTokenizer:
    def __init__(self, max_vocab: int = 8000):
        self.max_vocab = max_vocab
        self.word2idx = {"<PAD>": 0, "<UNK>": 1, "<BOS>": 2, "<EOS>": 3}
        self.idx2word = {0: "<PAD>", 1: "<UNK>", 2: "<BOS>", 3: "<EOS>"}
        
    def tokenize(self, text: str) -> List[str]:
        # Preserve operational code tokens, backticks, numbers
        return re.findall(r"[A-Za-z0-9_]+|`[^`]+`|[.,!?;:\"'\-=\(\)\/\\]|\n", text)
        
    def fit(self, texts: List[str]):
        counter = Counter()
        for t in texts:
            counter.update(self.tokenize(t))
        for word, _ in counter.most_common(self.max_vocab - len(self.word2idx)):
            idx = len(self.word2idx)
            self.word2idx[word] = idx
            self.idx2word[idx] = word
            
    def encode(self, text: str, max_len: int = 128, add_bos_eos: bool = False) -> List[int]:
        toks = self.tokenize(text)
        ids = [self.word2idx["<BOS>"]] if add_bos_eos else []
        for t in toks:
            ids.append(self.word2idx.get(t, self.word2idx["<UNK>"]))
        if add_bos_eos:
            ids.append(self.word2idx["<EOS>"])
        if len(ids) > max_len:
            ids = ids[:max_len]
        else:
            ids += [self.word2idx["<PAD>"]] * (max_len - len(ids))
        return ids
        
    def decode(self, ids: List[int]) -> str:
        tokens = []
        for i in ids:
            if i in [self.word2idx["<PAD>"], self.word2idx["<BOS>"]]:
                continue
            if i == self.word2idx["<EOS>"]:
                break
            tokens.append(self.idx2word.get(i, ""))
        return " ".join(tokens).replace(" \n ", "\n")

import re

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

class AIOpsSeq2SeqTransformer(nn.Module):
    def __init__(self, src_vocab: int, tgt_vocab: int, d_model: int = 128, nhead: int = 4, num_layers: int = 2):
        super().__init__()
        self.d_model = d_model
        self.src_embed = nn.Embedding(src_vocab, d_model, padding_idx=0)
        self.tgt_embed = nn.Embedding(tgt_vocab, d_model, padding_idx=0)
        self.pos_encoder = PositionalEncoding(d_model)
        self.transformer = nn.Transformer(
            d_model=d_model, nhead=nhead, num_encoder_layers=num_layers, num_decoder_layers=num_layers,
            dim_feedforward=256, dropout=0.1, batch_first=True
        )
        self.fc_out = nn.Linear(d_model, tgt_vocab)

    def generate_square_subsequent_mask(self, sz):
        mask = (torch.triu(torch.ones(sz, sz)) == 1).transpose(0, 1)
        mask = mask.float().masked_fill(mask == 0, float('-inf')).masked_fill(mask == 1, float(0.0))
        return mask

    def forward(self, src, tgt):
        src_padding_mask = (src == 0)
        tgt_padding_mask = (tgt == 0)
        tgt_mask = self.generate_square_subsequent_mask(tgt.size(1)).to(src.device)
        
        src_emb = self.pos_encoder(self.src_embed(src))
        tgt_emb = self.pos_encoder(self.tgt_embed(tgt))
        
        out = self.transformer(
            src_emb, tgt_emb,
            tgt_mask=tgt_mask,
            src_key_padding_mask=src_padding_mask,
            tgt_key_padding_mask=tgt_padding_mask
        )
        return self.fc_out(out)

class SeqDataset(Dataset):
    def __init__(self, pairs: List[Tuple[str, str]], src_tok: SeqTokenizer, tgt_tok: SeqTokenizer):
        self.pairs = pairs
        self.src_tok = src_tok
        self.tgt_tok = tgt_tok
        
    def __len__(self):
        return len(self.pairs)
        
    def __getitem__(self, idx):
        src_text, tgt_text = self.pairs[idx]
        src_ids = self.src_tok.encode(src_text, max_len=48, add_bos_eos=False)
        tgt_ids = self.tgt_tok.encode(tgt_text, max_len=80, add_bos_eos=True)
        return torch.tensor(src_ids, dtype=torch.long), torch.tensor(tgt_ids, dtype=torch.long)

def train_remediation_model():
    dataset_path = "ai-service/data/opspilot_aiops_dataset.jsonl"
    models_dir = "ai-service/models"
    os.makedirs(models_dir, exist_ok=True)
    
    print("\n" + "=" * 75)
    print(">>> TRAINING MODEL 2: NEURAL PRESCRIPTIVE REMEDIATION GENERATOR")
    print("=" * 75)
    
    if not os.path.exists(dataset_path):
        print(f"[!] Dataset not found at {dataset_path}")
        return
        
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
    
    with open(os.path.join(models_dir, "remediation_src_tok.json"), "w") as f:
        json.dump(src_tok.word2idx, f)
    with open(os.path.join(models_dir, "remediation_tgt_tok.json"), "w") as f:
        json.dump(tgt_tok.word2idx, f)
        
    dataset = SeqDataset(pairs, src_tok, tgt_tok)
    loader = DataLoader(dataset, batch_size=32, shuffle=True)
    
    model = AIOpsSeq2SeqTransformer(
        src_vocab=len(src_tok.word2idx),
        tgt_vocab=len(tgt_tok.word2idx),
        d_model=128,
        nhead=4,
        num_layers=2
    ).to(DEVICE)
    
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-3)
    criterion = nn.CrossEntropyLoss(ignore_index=0)
    
    epochs = 4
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
            optimizer.step()
            total_loss += loss.item()
            
        avg_loss = total_loss / len(loader)
        perplexity = math.exp(min(avg_loss, 20))
        print(f"Epoch {epoch:02d}/{epochs:02d} [{time.time()-t0:.1f}s] - Remediation Loss: {avg_loss:.4f}, Perplexity: {perplexity:.2f}")
        
    save_path = os.path.join(models_dir, "opspilot_remediation_generator.pt")
    torch.save(model.state_dict(), save_path)
    print(f"[✓] Remediation Model Saved to {save_path}")
    print("=" * 75)
    return save_path

if __name__ == "__main__":
    train_remediation_model()
