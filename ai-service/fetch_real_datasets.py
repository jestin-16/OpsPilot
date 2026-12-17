#!/usr/bin/env python3
"""
OpsPilot Real Dataset Downloader & Normalizer
Fetches real production system logs from LogHub (Apache, Linux, OpenStack, HDFS,
Hadoop, OpenSSH, ZooKeeper, Spark, BGL) and builds a unified multi-domain AIOps corpus.
"""

import os
import re
import csv
import io
import json
import urllib.request
from typing import List, Dict, Any

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DATASETS = [
    {
        "name": "Apache",
        "system": "web-server",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/Apache/Apache_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "Linux",
        "system": "linux-kernel",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/Linux/Linux_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "OpenStack",
        "system": "cloud-infrastructure",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/OpenStack/OpenStack_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "HDFS",
        "system": "distributed-storage",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/HDFS/HDFS_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "Hadoop",
        "system": "data-processing",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/Hadoop/Hadoop_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "OpenSSH",
        "system": "auth-service",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/OpenSSH/OpenSSH_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "ZooKeeper",
        "system": "coordination-cluster",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/Zookeeper/Zookeeper_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "Spark",
        "system": "spark-cluster",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/Spark/Spark_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    },
    {
        "name": "BGL",
        "system": "supercomputer-cluster",
        "url": "https://raw.githubusercontent.com/logpai/loghub/master/BGL/BGL_2k.log_structured.csv",
        "level_col": "Level",
        "content_col": "Content",
        "template_col": "EventTemplate"
    }
]

def classify_anomaly(content: str, level: str) -> tuple[int, str]:
    """Classifies log content into anomaly category and binary flag (0=Normal, 1=Anomaly)."""
    c = content.lower()
    lvl = level.lower() if level else ""
    
    # Critical Anomaly Patterns (aligned cleanly with OpsPilot AIOps taxonomy)
    if any(k in c for k in ["failed password", "authentication failure", "invalid user", "permission denied", "unauthorized", "403 forbidden"]):
        return 1, "AUTHENTICATION_FAILURE"
    elif any(k in c for k in ["cgroup out of memory", "oomkilled", "out of memory", "oom", "exit code 137", "exitcode 137"]):
        return 1, "KUBERNETES_OOM_KILLED"
    elif any(k in c for k in ["connection refused", "timeout", "timed out", "cannot connect", "no route to host", "broken pipe", "econnrefused", "socket hang up"]):
        return 1, "NETWORK_CONNECTION_FAILURE"
    elif any(k in c for k in ["disk full", "space left on device", "exhausted", "too many open files", "throttl"]):
        return 1, "RESOURCE_EXHAUSTION"
    elif any(k in c for k in ["error state", "segfault", "core dump", "crash", "terminated", "fatal", "died", "sigabrt", "sigsegv"]):
        return 1, "SERVICE_CRASH"
    elif any(k in c for k in ["file not found", "no such file", "checksum mismatch", "syntax error", "missing bean", "yamlexception", "invalid configuration"]):
        return 1, "CONFIG_FILE_ERROR"
    elif "error" in lvl or "severe" in lvl or "fatal" in lvl or "crit" in lvl:
        return 1, "GENERAL_ERROR"
    elif "warn" in lvl:
        return 1, "WARNING_ANOMALY"
    else:
        return 0, "NORMAL_TELEMETRY"

def download_and_process():
    data_dir = os.path.join(BASE_DIR, "data")
    out_dir = os.path.join(data_dir, "raw")
    os.makedirs(out_dir, exist_ok=True)
    all_records = []
    
    print("=" * 70)
    print("       FETCHING REAL-WORLD LOGHUB PRODUCTION DATASETS")
    print("=" * 70)
    
    for ds in DATASETS:
        name = ds["name"]
        url = ds["url"]
        csv_file = os.path.join(out_dir, f"{name}_structured.csv")
        
        try:
            if not os.path.exists(csv_file):
                print(f"[*] Downloading {name} dataset from {url}...")
                req = urllib.request.Request(url, headers={'User-Agent': 'OpsPilot-Dataset-Fetcher/1.0'})
                with urllib.request.urlopen(req, timeout=30) as response, open(csv_file, 'wb') as f:
                    f.write(response.read())
                print(f"[+] Downloaded {name} successfully.")
            else:
                print(f"[i] Using cached {name} at {csv_file}")
                
            # Process CSV
            with open(csv_file, 'r', encoding='utf-8', errors='ignore') as f:
                reader = csv.DictReader(f)
                count = 0
                for row in reader:
                    content = row.get(ds["content_col"], "")
                    level = row.get(ds["level_col"], "INFO")
                    template = row.get(ds["template_col"], "")
                    
                    if not content or len(content.strip()) < 5:
                        continue
                        
                    is_anomaly, category = classify_anomaly(content, level)
                    
                    record = {
                        "dataset": name,
                        "system": ds["system"],
                        "level": level,
                        "message": content.strip(),
                        "template": template,
                        "is_anomaly": is_anomaly,
                        "category": category
                    }
                    all_records.append(record)
                    count += 1
                print(f"[+] Loaded {count} structured records from {name}.")
        except Exception as e:
            print(f"[!] Warning: Failed to process {name}: {e}")
            
    # Also load the existing AIOps failure telemetry from dataset_generator.py
    aiops_synthetic_path = os.path.join(data_dir, "opspilot_aiops_dataset.jsonl")
    if os.path.exists(aiops_synthetic_path):
        print("[*] Incorporating specialized AIOps Kubernetes & Spring Boot incident traces...")
        with open(aiops_synthetic_path, 'r', encoding='utf-8') as f:
            for line in f:
                item = json.loads(line)
                for log in item["input_context"]["errorLogs"]:
                    all_records.append({
                        "dataset": "OpsPilot-AIOps",
                        "system": log.get("sourceService", "backend-service"),
                        "level": log.get("logLevel", "ERROR"),
                        "message": log.get("message", "").strip(),
                        "template": item["domain"],
                        "is_anomaly": 1,
                        "category": item["domain"]
                    })
                    
    # Save the unified dataset
    unified_path = os.path.join(data_dir, "master_aiops_telemetry.jsonl")
    with open(unified_path, "w", encoding="utf-8") as f:
        for r in all_records:
            f.write(json.dumps(r) + "\n")
            
    print("=" * 70)
    print(f"[✓] MASTER DATASET GENERATED: {len(all_records)} total records saved to {unified_path}")
    
    # Category statistics
    from collections import Counter
    cats = Counter([r["category"] for r in all_records])
    print("[*] Category Distribution:")
    for cat, num in cats.most_common():
        print(f"    - {cat:<32}: {num:>6} records ({num/len(all_records)*100:.1f}%)")
    print("=" * 70)
    return unified_path

if __name__ == "__main__":
    download_and_process()
