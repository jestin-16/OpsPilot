"""
OpsPilot Neural Model Definitions & Tokenizers
Contains shared model architectures and tokenization utilities for training and inference.
"""

import re
import json
import math
from typing import List, Dict, Tuple
from collections import Counter, OrderedDict

import torch
import torch.nn as nn


class LogTokenizer:
    def __init__(self, max_vocab_size: int = 15000, cache_size: int = 1024):
        self.max_vocab_size = max_vocab_size
        self.cache_size = cache_size
        self.word2idx = {"<PAD>": 0, "<UNK>": 1, "<CLS>": 2, "<SEP>": 3}
        self.idx2word = {0: "<PAD>", 1: "<UNK>", 2: "<CLS>", 3: "<SEP>"}
        self._encode_cache: OrderedDict[Tuple[str, int], List[int]] = OrderedDict()

    def _tokenize_text(self, text: str) -> List[str]:
        text = text.lower()
        text = re.sub(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", "<IP>", text)
        text = re.sub(r"0x[0-9a-fA-F]+", "<HEX>", text)
        text = re.sub(r"\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(\.\d+)?", "<TIME>", text)
        tokens = re.findall(r"[a-zA-Z_][a-zA-Z0-9_\.]*|<[A-Z]+>|[\-\:\/]", text)
        return tokens

    def fit(self, texts: List[str]):
        self._encode_cache.clear()
        counter = Counter()
        for t in texts:
            counter.update(self._tokenize_text(t))

        most_common = counter.most_common(self.max_vocab_size - len(self.word2idx))
        for word, _ in most_common:
            idx = len(self.word2idx)
            self.word2idx[word] = idx
            self.idx2word[idx] = word

    def encode(self, text: str, max_len: int = 64) -> List[int]:
        key = (text, max_len)
        cached = self._encode_cache.get(key)
        if cached is not None:
            self._encode_cache.move_to_end(key)
            return cached

        tokens = self._tokenize_text(text)
        ids = [self.word2idx.get("<CLS>")]
        for tok in tokens[: max_len - 2]:
            ids.append(self.word2idx.get(tok, self.word2idx["<UNK>"]))
        ids.append(self.word2idx.get("<SEP>"))
        if len(ids) < max_len:
            ids += [self.word2idx["<PAD>"]] * (max_len - len(ids))
        result = ids[:max_len]

        if self.cache_size > 0 and len(text) <= 512:
            self._encode_cache[key] = result
            if len(self._encode_cache) > self.cache_size:
                self._encode_cache.popitem(last=False)
        return result

    def encode_batch(self, texts: List[str], max_len: int = 64) -> List[List[int]]:
        return [self.encode(t or "", max_len=max_len) for t in texts]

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


class SeqTokenizer:
    def __init__(self, max_vocab: int = 8000):
        self.max_vocab = max_vocab
        self.word2idx: Dict[str, int] = {"<PAD>": 0, "<UNK>": 1, "<BOS>": 2, "<EOS>": 3}
        self.idx2word: Dict[int, str] = {0: "<PAD>", 1: "<UNK>", 2: "<BOS>", 3: "<EOS>"}

    def tokenize(self, text: str) -> List[str]:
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
            if i in (self.word2idx["<PAD>"], self.word2idx["<BOS>"]):
                continue
            if i == self.word2idx["<EOS>"]:
                break
            tokens.append(self.idx2word.get(i, ""))
        return " ".join(tokens).replace(" \n ", "\n")

    @classmethod
    def from_word2idx(cls, word2idx: Dict[str, int], max_vocab: int = 8000) -> "SeqTokenizer":
        tok = cls(max_vocab=max(max_vocab, len(word2idx)))
        tok.word2idx = word2idx
        tok.idx2word = {int(v): k for k, v in word2idx.items()}
        return tok


class PositionalEncoding(nn.Module):
    def __init__(self, d_model: int, max_len: int = 256):
        super().__init__()
        pe = torch.zeros(max_len, d_model)
        position = torch.arange(0, max_len, dtype=torch.float).unsqueeze(1)
        div_term = torch.exp(torch.arange(0, d_model, 2).float() * (-math.log(10000.0) / d_model))
        pe[:, 0::2] = torch.sin(position * div_term)
        pe[:, 1::2] = torch.cos(position * div_term)
        self.register_buffer("pe", pe.unsqueeze(0))

    def forward(self, x):
        return x + self.pe[:, : x.size(1)]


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
        padding_mask = x == 0
        out = self.embedding(x)
        out = self.pos_encoder(out)
        out = self.transformer(out, src_key_padding_mask=padding_mask)
        mask = (~padding_mask).unsqueeze(-1).float()
        pooled = (out * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
        return self.fc(pooled)


class OptimizedLogTransformer(nn.Module):
    def __init__(
        self,
        vocab_size: int,
        num_classes: int,
        d_model: int = 256,
        nhead: int = 8,
        dim_feedforward: int = 512,
        dropout: float = 0.25,
    ):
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
            nn.Linear(d_model, num_classes),
        )

    def forward(self, x):
        padding_mask = x == 0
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
        return self.classifier(fused)


class AIOpsSeq2SeqTransformer(nn.Module):
    def __init__(self, src_vocab: int, tgt_vocab: int, d_model: int = 128, nhead: int = 4, num_layers: int = 2):
        super().__init__()
        self.d_model = d_model
        self.src_embed = nn.Embedding(src_vocab, d_model, padding_idx=0)
        self.tgt_embed = nn.Embedding(tgt_vocab, d_model, padding_idx=0)
        self.pos_encoder = PositionalEncoding(d_model)
        self.transformer = nn.Transformer(
            d_model=d_model,
            nhead=nhead,
            num_encoder_layers=num_layers,
            num_decoder_layers=num_layers,
            dim_feedforward=256,
            dropout=0.1,
            batch_first=True,
        )
        self.fc_out = nn.Linear(d_model, tgt_vocab)

    def generate_square_subsequent_mask(self, sz: int):
        mask = (torch.triu(torch.ones(sz, sz)) == 1).transpose(0, 1)
        return mask.float().masked_fill(mask == 0, float("-inf")).masked_fill(mask == 1, float(0.0))

    def forward(self, src, tgt):
        src_padding_mask = src == 0
        tgt_padding_mask = tgt == 0
        tgt_mask = self.generate_square_subsequent_mask(tgt.size(1)).to(src.device)

        src_emb = self.pos_encoder(self.src_embed(src))
        tgt_emb = self.pos_encoder(self.tgt_embed(tgt))

        out = self.transformer(
            src_emb,
            tgt_emb,
            tgt_mask=tgt_mask,
            src_key_padding_mask=src_padding_mask,
            tgt_key_padding_mask=tgt_padding_mask,
        )
        return self.fc_out(out)
