"""
OpsPilot Neural Model Definitions & Tokenizers
Contains shared model architectures and tokenization utilities for training and inference.
Optimized for subword exception generalization, calibrated probabilities, and fast ONNX INT8 CPU serving.
"""

import re
import json
import math
from typing import List, Dict, Tuple
from collections import Counter, OrderedDict

import torch
import torch.nn as nn

# High-signal status / exit / error codes preserved verbatim instead of collapsed to <NUM>
PRESERVED_CODES = {
    "0", "1", "11", "110", "111", "127", "137", "139", "143",
    "200", "201", "204", "301", "302", "400", "401", "403", "404",
    "408", "409", "422", "429", "500", "502", "503", "504",
}

_RE_TIME = re.compile(r"\b\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b")
_RE_IP = re.compile(r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")
_RE_URL = re.compile(r"https?://[^\s\"']+")
_RE_UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
_RE_HEX = re.compile(r"\b0x[0-9a-fA-F]+\b")
_RE_LONG_HEX = re.compile(r"\b[0-9a-fA-F]{12,}\b")
_RE_MS = re.compile(r"\b\d+(?:\.\d+)?\s*(?:ms|s|sec|min|ns)\b", re.IGNORECASE)
_RE_SIZE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:kb|mb|gb|tb|kib|mib|gib|b)\b", re.IGNORECASE)
_RE_PCT = re.compile(r"\b(\d+(?:\.\d+)?)\s*%")
_RE_USD = re.compile(r"\$\d+(?:,\d{3})*(?:\.\d+)?")
_RE_TSERR = re.compile(r"\bTS\d{4}\b")
_RE_CAMEL = re.compile(r"([a-z0-9])([A-Z])")
_RE_CAMEL_ACR = re.compile(r"([A-Z]+)([A-Z][a-z])")
_RE_RAW_TOK = re.compile(r"[a-zA-Z0-9_]+|<[A-Z]+>")


def _bucket_pct(match: re.Match) -> str:
    try:
        val = float(match.group(1))
        if val >= 90:
            return " <PCT_CRIT> "
        if val >= 75:
            return " <PCT_HIGH> "
        return " <PCT_OK> "
    except Exception:
        return " <PCT> "


class LogTokenizer:
    """
    Semantic-aware log tokenizer with CamelCase/snake_case/dotted sub-tokenization.
    Generalizes cleanly to unseen Java/Go/Node/Python/Kubernetes exceptions while keeping
    HTTP/exit codes and semantic magnitude tokens (<PCT_CRIT>, <USD>, <MS>, <IP>, <TIME>).
    """

    def __init__(self, max_vocab_size: int = 12000, cache_size: int = 2048, version: int = 2):
        self.max_vocab_size = max_vocab_size
        self.cache_size = cache_size
        self.version = version
        self.word2idx: Dict[str, int] = {"<PAD>": 0, "<UNK>": 1, "<CLS>": 2, "<SEP>": 3}
        self.idx2word: Dict[int, str] = {0: "<PAD>", 1: "<UNK>", 2: "<CLS>", 3: "<SEP>"}
        self._encode_cache: OrderedDict[Tuple[str, int], List[int]] = OrderedDict()

    def _tokenize_text(self, text: str) -> List[str]:
        if not text:
            return []
        if self.version < 2:
            # Backward-compatible tokenization if loading a legacy v1 tokenizer.json
            t = text.lower()
            t = re.sub(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}", "<IP>", t)
            t = re.sub(r"0x[0-9a-fA-F]+", "<HEX>", t)
            t = re.sub(r"\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(\.\d+)?", "<TIME>", t)
            return re.findall(r"[a-zA-Z_][a-zA-Z0-9_\.]*|<[A-Z]+>|[\-\:\/]", t)

        t = _RE_TIME.sub(" <TIME> ", text)
        t = _RE_URL.sub(" <URL> ", t)
        t = _RE_UUID.sub(" <UUID> ", t)
        t = _RE_IP.sub(" <IP> ", t)
        t = _RE_HEX.sub(" <HEX> ", t)
        t = _RE_LONG_HEX.sub(" <HEX> ", t)
        t = _RE_TSERR.sub(" <TS_ERR> ", t)
        t = _RE_USD.sub(" <USD> ", t)
        t = _RE_PCT.sub(_bucket_pct, t)
        t = _RE_SIZE.sub(" <SIZE> ", t)
        t = _RE_MS.sub(" <MS> ", t)

        # Split CamelCase & acronyms before lowercasing so ExpiredJwtException -> expired jwt exception
        t = _RE_CAMEL_ACR.sub(r"\1 \2", t)
        t = _RE_CAMEL.sub(r"\1 \2", t)

        # Preserve underscore words only as components too
        raw_tokens = _RE_RAW_TOK.findall(t)
        tokens: List[str] = []
        for tok in raw_tokens:
            if tok.startswith("<") and tok.endswith(">"):
                tokens.append(tok)
                continue
            low = tok.lower()
            if low.isdigit():
                if low in PRESERVED_CODES:
                    tokens.append(low)
                else:
                    tokens.append("<NUM>")
                continue
            if "_" in low:
                parts = [p for p in low.split("_") if p]
                if len(parts) > 1:
                    tokens.append(low)
                    tokens.extend(parts)
                elif parts:
                    tokens.append(parts[0])
                continue
            tokens.append(low)
        return tokens

    def fit(self, texts: List[str]):
        self._encode_cache.clear()
        counter = Counter()
        for t in texts:
            counter.update(self._tokenize_text(t))

        most_common = counter.most_common(self.max_vocab_size - len(self.word2idx))
        for word, _ in most_common:
            if word not in self.word2idx:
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
        ids = [self.word2idx.get("<CLS>", 2)]
        unk = self.word2idx.get("<UNK>", 1)
        for tok in tokens[: max_len - 2]:
            ids.append(self.word2idx.get(tok, unk))
        ids.append(self.word2idx.get("<SEP>", 3))
        pad = self.word2idx.get("<PAD>", 0)
        if len(ids) < max_len:
            ids += [pad] * (max_len - len(ids))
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
            json.dump(
                {
                    "word2idx": self.word2idx,
                    "max_vocab_size": self.max_vocab_size,
                    "version": self.version,
                },
                f,
            )

    @classmethod
    def load(cls, filepath: str) -> "LogTokenizer":
        with open(filepath, "r", encoding="utf-8") as f:
            data = json.load(f)
        tok = cls(max_vocab_size=data["max_vocab_size"], version=int(data.get("version", 1)))
        tok.word2idx = data["word2idx"]
        tok.idx2word = {int(v): k for k, v in tok.word2idx.items()}
        return tok


class SeqTokenizer:
    def __init__(self, max_vocab: int = 8000):
        self.max_vocab = max_vocab
        self.word2idx: Dict[str, int] = {"<PAD>": 0, "<UNK>": 1, "<BOS>": 2, "<EOS>": 3}
        self.idx2word: Dict[int, str] = {0: "<PAD>", 1: "<UNK>", 2: "<BOS>", 3: "<EOS>"}

    def tokenize(self, text: str) -> List[str]:
        return re.findall(r"[A-Za-z0-9_]+|`[^`]+`|[.,!?;:\"'\-=\(\)\/\\]|\n", text or "")

    def fit(self, texts: List[str]):
        counter = Counter()
        for t in texts:
            counter.update(self.tokenize(t))
        for word, _ in counter.most_common(self.max_vocab - len(self.word2idx)):
            if word not in self.word2idx:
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
        text = " ".join(tokens)
        # Clean spacing artifacts around punctuation, paths, identifiers, and newlines
        # while preserving spaces before CLI flags (e.g. "docker ps -a", "npx tsc --noEmit")
        text = text.replace(" \n ", "\n").replace(" \n", "\n").replace("\n ", "\n")
        text = re.sub(r"\s+([.,!?;:\)])", r"\1", text)
        text = re.sub(r"(\()\s+", r"\1", text)
        text = re.sub(r"([A-Za-z0-9_])\s*\/\s*([A-Za-z0-9_\.\-])", r"\1/\2", text)
        text = re.sub(r"([A-Za-z0-9_])\s*=\s*([A-Za-z0-9_\.\-])", r"\1=\2", text)
        text = re.sub(r"([A-Za-z0-9_])\s*-\s*([A-Za-z0-9_])", r"\1-\2", text)
        text = re.sub(r"-\s+-\s*", "--", text)
        text = re.sub(r"(\d)\s*\.\s*(\d)", r"\1.\2", text)
        text = re.sub(r"([A-Za-z0-9])\s*\.\s*([A-Za-z])", r"\1.\2", text)
        text = re.sub(r"(\n\d+\.)(?=[A-Za-z`])", r"\1 ", text)
        text = re.sub(r"^(\d+\.)(?=[A-Za-z`])", r"\1 ", text)
        text = re.sub(r"  +", " ", text)
        return text.strip()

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
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=1, enable_nested_tensor=False)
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
    """
    Pre-LN Dual-Pooling Transformer Encoder (Mean + Max) with GELU MLP head.
    Designed for fast CPU ONNX INT8 dynamic batch inference and calibrated classification.
    """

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
        self.embed_norm = nn.LayerNorm(d_model)
        self.embed_drop = nn.Dropout(dropout)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=d_model,
            nhead=nhead,
            dim_feedforward=dim_feedforward,
            dropout=dropout,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=2, enable_nested_tensor=False)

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
        out = self.embed_drop(self.embed_norm(out))
        out = self.transformer(out, src_key_padding_mask=padding_mask)

        mask = (~padding_mask).unsqueeze(-1).float()
        mean_pooled = (out * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)

        # -1e4 is numerically clean for FP32 and dynamic INT8 quantization
        out_masked = out.masked_fill(padding_mask.unsqueeze(-1), -1e4)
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
            norm_first=True,
        )
        self.fc_out = nn.Linear(d_model, tgt_vocab)

    def generate_square_subsequent_mask(self, sz: int, device=None):
        # Boolean mask matches padding_mask dtype cleanly (no deprecation warning)
        return torch.triu(torch.ones((sz, sz), dtype=torch.bool, device=device), diagonal=1)

    def forward(self, src, tgt):
        src_padding_mask = src == 0
        tgt_padding_mask = tgt == 0
        tgt_mask = self.generate_square_subsequent_mask(tgt.size(1), device=src.device)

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
