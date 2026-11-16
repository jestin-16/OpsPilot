"""
OpsPilot Neural Model Definitions & Tokenizer
Contains model architectures and tokenization utilities for training and inference.
"""

import re
import json
import math
from typing import List
from collections import Counter

import torch
import torch.nn as nn

class LogTokenizer:
    def __init__(self, max_vocab_size: int = 15000):
        self.max_vocab_size = max_vocab_size
        self.word2idx = {"<PAD>": 0, "<UNK>": 1, "<CLS>": 2, "<SEP>": 3}
        self.idx2word = {0: "<PAD>", 1: "<UNK>", 2: "<CLS>", 3: "<SEP>"}
        
    def _tokenize_text(self, text: str) -> List[str]:
        text = text.lower()
        text = re.sub(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", "<IP>", text)
        text = re.sub(r"0x[0-9a-fA-F]+", "<HEX>", text)
        text = re.sub(r"\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(\.\d+)?", "<TIME>", text)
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
