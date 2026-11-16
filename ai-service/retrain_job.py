"""
OpsPilot Sovereign AIOps Continuous Drift Detection & Adaptive Re-training Engine
Monitors telemetry distribution drift, runs safety-gated fine-tuning, and manages model versions.
"""

import os
import json
import time
import random
import math
from typing import List, Dict, Any, Tuple
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader

from model_def import LogTokenizer, OptimizedLogTransformer
from export_onnx import export_and_benchmark

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
MODELS_DIR = os.path.join(BASE_DIR, "models")

MASTER_DATASET = os.path.join(DATA_DIR, "master_aiops_telemetry.jsonl")
CHAMPION_PATH = os.path.join(MODELS_DIR, "opspilot_aiops_champion.pt")
TOKENIZER_PATH = os.path.join(MODELS_DIR, "tokenizer.json")
CLASSES_PATH = os.path.join(MODELS_DIR, "classes.json")
AUDIT_LOG_PATH = os.path.join(MODELS_DIR, "retraining_audit_log.json")

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")

class TelemetryDataset(Dataset):
    def __init__(self, records: List[Dict[str, Any]], tokenizer: LogTokenizer, cat2idx: Dict[str, int], max_len: int = 64):
        self.samples = []
        for r in records:
            cat = r.get("category", "NORMAL_TELEMETRY")
            if cat in cat2idx:
                msg = r.get("message", "")
                seq = tokenizer.encode(msg, max_len=max_len)
                self.samples.append((torch.tensor(seq, dtype=torch.long), cat2idx[cat]))

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        return self.samples[idx]

def compute_drift_metrics(samples: List[str], tokenizer: LogTokenizer) -> Dict[str, float]:
    """Calculates vocabulary Out-Of-Vocabulary (OOV) rate and length shifts."""
    if not samples:
        return {"oov_rate": 0.0, "sample_count": 0}
        
    total_tokens = 0
    oov_tokens = 0
    unk_id = tokenizer.word2idx.get("<UNK>", 1)
    
    for s in samples:
        tokens = tokenizer.encode(s)
        total_tokens += len(tokens)
        oov_tokens += tokens.count(unk_id)
        
    oov_rate = (oov_tokens / max(total_tokens, 1)) * 100
    return {
        "sample_count": len(samples),
        "total_tokens": total_tokens,
        "oov_tokens": oov_tokens,
        "oov_rate_pct": round(oov_rate, 2)
    }

def run_continuous_retraining(incoming_records: List[Dict[str, Any]] = None, epochs: int = 3) -> Dict[str, Any]:
    print("=" * 60)
    print("OpsPilot Continuous Learning & Drift Adaptation Pipeline")
    print("=" * 60)

    # 1. Load artifacts
    tokenizer = LogTokenizer.load(TOKENIZER_PATH)
    with open(CLASSES_PATH, "r", encoding="utf-8") as f:
        meta = json.load(f)
    classes = meta["classes"]
    cat2idx = meta["cat2idx"]
    vocab_size = len(tokenizer.word2idx)
    num_classes = len(classes)

    # 2. Check incoming records or sample drift from master
    if not incoming_records:
        print("[*] No live incoming stream provided; sampling 500 recent production telemetry events...")
        with open(MASTER_DATASET, "r", encoding="utf-8") as f:
            all_lines = [json.loads(line) for line in f]
        incoming_records = random.sample(all_lines, min(500, len(all_lines)))

    drift_info = compute_drift_metrics([r.get("message", "") for r in incoming_records], tokenizer)
    print(f"Drift Analysis on {drift_info['sample_count']} samples:")
    print(f"  OOV Rate: {drift_info['oov_rate_pct']}%")

    # 3. Create fine-tuning set with 30% replay buffer from master to prevent catastrophic forgetting
    with open(MASTER_DATASET, "r", encoding="utf-8") as f:
        master_sample = [json.loads(line) for line in f]
    replay_buffer = random.sample(master_sample, min(300, len(master_sample)))
    fine_tune_data = incoming_records + replay_buffer
    random.shuffle(fine_tune_data)

    # Split train/eval
    split_idx = int(len(fine_tune_data) * 0.8)
    train_set = fine_tune_data[:split_idx]
    eval_set = fine_tune_data[split_idx:]

    train_loader = DataLoader(TelemetryDataset(train_set, tokenizer, cat2idx), batch_size=32, shuffle=True)
    eval_loader = DataLoader(TelemetryDataset(eval_set, tokenizer, cat2idx), batch_size=32, shuffle=False)

    # 4. Load Candidate Model
    candidate_model = OptimizedLogTransformer(vocab_size=vocab_size, num_classes=num_classes)
    candidate_model.load_state_dict(torch.load(CHAMPION_PATH, map_location=DEVICE))
    candidate_model.to(DEVICE)

    # 5. Fine-tune with low learning rate (1e-5)
    optimizer = torch.optim.AdamW(candidate_model.parameters(), lr=1e-5, weight_decay=1e-4)
    criterion = nn.CrossEntropyLoss()

    print(f"Fine-tuning candidate weights on {len(train_set)} records ({epochs} epochs, lr=1e-5)...")
    candidate_model.train()
    for ep in range(epochs):
        total_loss = 0.0
        for x_b, y_b in train_loader:
            x_b, y_b = x_b.to(DEVICE), y_b.to(DEVICE)
            optimizer.zero_grad()
            logits = candidate_model(x_b)
            loss = criterion(logits, y_b)
            loss.backward()
            nn.utils.clip_grad_norm_(candidate_model.parameters(), 1.0)
            optimizer.step()
            total_loss += loss.item()
        avg_loss = total_loss / len(train_loader)
        print(f"  Epoch {ep+1}/{epochs} - Loss: {avg_loss:.4f}")

    # 6. Evaluation Gate
    candidate_model.eval()
    correct = 0
    total = 0
    with torch.no_grad():
        for x_b, y_b in eval_loader:
            x_b, y_b = x_b.to(DEVICE), y_b.to(DEVICE)
            preds = candidate_model(x_b).argmax(dim=-1)
            correct += (preds == y_b).sum().item()
            total += y_b.size(0)

    candidate_acc = (correct / max(total, 1)) * 100
    print(f"Candidate Evaluation Accuracy: {candidate_acc:.2f}% ({correct}/{total})")

    # Safety Gate: Must achieve >= 95% accuracy on holdout to replace champion
    promoted = False
    if candidate_acc >= 95.0:
        promoted = True
        torch.save(candidate_model.state_dict(), CHAMPION_PATH)
        print(f"[✓] Safety Gate Passed! Candidate checkpoint promoted to Champion.")
        print(f"Re-exporting ONNX and INT8 quantized artifacts...")
        export_and_benchmark()
    else:
        print(f"[!] Safety Gate Alert: Candidate accuracy ({candidate_acc:.2f}%) below threshold. Rollback to prior champion retained.")

    audit_entry = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "drift_metrics": drift_info,
        "fine_tune_samples": len(train_set),
        "candidate_accuracy": round(candidate_acc, 2),
        "promoted_to_champion": promoted,
        "engine": "OpsPilot-Adaptive-Retrainer"
    }

    # Append to audit log
    history = []
    if os.path.exists(AUDIT_LOG_PATH):
        try:
            with open(AUDIT_LOG_PATH, "r", encoding="utf-8") as f:
                history = json.load(f)
        except Exception:
            history = []
    history.append(audit_entry)
    with open(AUDIT_LOG_PATH, "w", encoding="utf-8") as f:
        json.dump(history, f, indent=2)

    return audit_entry

if __name__ == "__main__":
    result = run_continuous_retraining(epochs=2)
    print("Pipeline result:", result)
