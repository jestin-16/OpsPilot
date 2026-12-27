# OpsPilot AI Reproducible Evaluation Report

- Generated: `2026-12-27T21:51:59+0530` (seed `42`)
- Engine mode: `ONNX-INT8` · Classes: `22` · Temp: `0.75`
- Note: heldout_test_split.jsonl and ood_feature_benchmark.jsonl are project-curated/generated datasets, not live held-out production logs. Metrics reflect benchmark consistency, not production accuracy.

## Partition Leakage Audit
- Master rows: `12267` | Held-out rows: `1534` | OOD rows: `47`
- Normalized template overlap (train vs held-out): `259` / `1197` (`21.64%`)
- OOD exact messages in master: `0` | OOD template matches in train: `4`

## Held-Out Split Runtime Parity
- PT vs ONNX FP32 agreement: `100.000%` (max logit diff `2.9e-06`)
- PT vs ONNX INT8 agreement: `99.935%` (max logit diff `0.10161`)

| Runtime | ECE (raw) | ECE (temp) | Raw Acc | Raw Macro-F1 | Override Acc | Override Macro-F1 | Normal FP |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `pytorch_fp32` | 0.03157 | 0.00759 | 99.15% | 99.41% | 99.15% | 99.41% | 5/345 |
| `onnx_fp32` | 0.03157 | 0.00759 | 99.15% | 99.41% | 99.15% | 99.41% | 5/345 |
| `onnx_int8` | 0.03208 | 0.00827 | 99.09% | 99.38% | 99.09% | 99.38% | 6/345 |

## Realistic Fixtures (36 cases)
- ONNX INT8 raw: `35/36`
- ONNX INT8 w/ signature override: `33/36`
- Misses w/ override: `3`

## Inference Latency (CPU)
| Runtime | Batch 1 p50 (ms) | Batch 1 p95 (ms) | Batch 100 p50 (ms) | Batch 100 p95 (ms) |
| --- | --- | --- | --- | --- |
| `pytorch_fp32` | 3.474 | 5.04 | 114.709 | 125.609 |
| `onnx_fp32` | 2.249 | 2.48 | 152.58 | 244.017 |
| `onnx_int8` | 1.953 | 2.567 | 102.449 | 126.401 |
