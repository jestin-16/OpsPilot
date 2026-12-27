"""
OpsPilot Sovereign AI Microservice
FastAPI server exposing diagnostic, risk assessment, capability mapping, and
conversational AIOps endpoints on port 8086.
"""

import time
from typing import List, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from engine import (
    OpsPilotAiEngine,
    DiagnosisRequest,
    DiagnosisResponse,
    PipelineAnalysisRequest,
    PipelineAnalysisResponse,
    ErrorAnalysisRequest,
    ErrorAnalysisResponse,
    RiskAssessmentRequest,
    RiskAssessmentResponse,
    FEATURE_MODEL_MAP,
    LogItem,
)
from agent import (
    OpsPilotAgent,
    AgentStepRequest,
    AgentStepResponse,
)

app = FastAPI(
    title="OpsPilot Sovereign AIOps Engine",
    description="On-premise, self-hosted AIOps intelligence microservice",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

engine = OpsPilotAiEngine()
agent = OpsPilotAgent(engine)


class ChatRequest(BaseModel):
    prompt: str
    projectName: Optional[str] = None
    deploymentId: Optional[int] = None
    logs: Optional[List[LogItem]] = []
    evidence: Optional[List[str]] = []


class ChatResponse(BaseModel):
    reply: str
    model: str
    inferenceTimeMs: int


class ClassifyRequest(BaseModel):
    logMessage: str


class ClassifyResponse(BaseModel):
    category: str
    severity: str
    confidence: float


class BatchClassifyRequest(BaseModel):
    logMessages: List[str] = Field(default_factory=list, max_length=100)


class BatchClassifyResponse(BaseModel):
    results: List[ClassifyResponse]
    engineMode: str
    inferenceTimeMs: int


class DriftCheckRequest(BaseModel):
    samples: List[str] = Field(default_factory=list, max_length=500)


@app.get("/api/v1/ai/health")
def health():
    ollama = agent.get_ollama_status()
    return {
        "status": "UP" if engine.is_neural_ready else "DEGRADED",
        "service": "opspilot-ai-service",
        "ready": engine.is_neural_ready,
        "remediation_ready": engine.is_remediation_ready,
        "device": engine.device,
        "engine_mode": engine.engine_mode,
        "agent_mode": f"Ollama ({ollama['ollama_model']}) + {engine.engine_mode}" if ollama["ollama_ready"] else f"HybridAgent ({engine.engine_mode})",
        "ollama_ready": ollama["ollama_ready"],
        "ollama_model": ollama["ollama_model"],
        "classes": len(engine.classes),
        "temperature": engine.temperature,
        "warmup_ms": engine.warmup_ms,
        "model": "OpsPilot-NeuralTransformer-v2",
    }


@app.get("/api/v1/ai/model-info")
def model_info():
    acc = engine.model_metadata.get("test_accuracy")
    macro_f1 = engine.model_metadata.get("macro_f1")
    ds_stats = engine.model_metadata.get("dataset_stats", {})
    test_total = ds_stats.get("test_samples") or engine.model_metadata.get("test_samples")
    ood = engine.model_metadata.get("ood_benchmark", {})
    ollama = agent.get_ollama_status()

    if not engine.is_neural_ready:
        acc_str = "Unavailable (classifier offline)"
    elif acc is not None and macro_f1 is not None and test_total:
        acc_str = f"{acc}% test accuracy ({macro_f1}% macro-F1) on {test_total:,} held-out logs"
    elif acc is not None and macro_f1 is not None:
        acc_str = f"{acc}% test accuracy ({macro_f1}% macro-F1)"
    else:
        acc_str = "Unavailable (evaluation report missing)"

    return {
        "model_name": "OpsPilot-NeuralTransformer-v2 (Pre-LN Dual-Pooling)",
        "architecture": "Pre-LN Transformer Encoder (8 Heads, 2 Layers, Dual-Pooling Fusion, Temp-Calibrated)",
        "remediation_model": "AIOpsSeq2SeqTransformer" if engine.is_remediation_ready else "Taxonomy-Fallback",
        "agent_runtime": f"Ollama {ollama['ollama_model']} + Tool-Calling Loop" if ollama["ollama_ready"] else f"Hybrid Tool-Calling Planner + {engine.engine_mode}",
        "ollama_ready": ollama["ollama_ready"],
        "ollama_model": ollama["ollama_model"],
        "accuracy": acc_str,
        "macro_f1": macro_f1,
        "temperature": engine.temperature,
        "tokenizer_version": getattr(engine.tokenizer, "version", 0) if engine.tokenizer else 0,
        "classes": len(engine.classes),
        "classes_list": engine.classes,
        "ood_accuracy_pct": ood.get("accuracy_pct"),
        "features_mapped": len(FEATURE_MODEL_MAP),
        "engine_mode": engine.engine_mode,
        "warmup_ms": engine.warmup_ms,
        "device": engine.device,
        "privacy": "Log classification runs in the AI service",
    }


@app.get("/api/v1/ai/capabilities")
def capabilities():
    return engine.get_capabilities()


@app.get("/api/v1/ai/metrics")
def model_metrics():
    return engine.get_metrics_snapshot()


@app.post("/api/v1/ai/drift-check")
def drift_check(request: DriftCheckRequest):
    return engine.compute_drift(request.samples)


@app.post("/api/v1/ai/diagnose", response_model=DiagnosisResponse)
def diagnose(request: DiagnosisRequest):
    try:
        return engine.diagnose(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Diagnostic inference error: {str(e)}")


@app.post("/api/v1/ai/assess-risk", response_model=RiskAssessmentResponse)
def assess_risk(request: RiskAssessmentRequest):
    try:
        return engine.assess_risk(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Risk assessment error: {str(e)}")


@app.post("/api/v1/ai/analyze-pipeline", response_model=PipelineAnalysisResponse)
def analyze_pipeline(request: PipelineAnalysisRequest):
    try:
        return engine.analyze_pipeline(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Pipeline analysis error: {str(e)}")


@app.post("/api/v1/ai/analyze-error", response_model=ErrorAnalysisResponse)
def analyze_error(request: ErrorAnalysisRequest):
    try:
        return engine.analyze_error(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error analysis failure: {str(e)}")


@app.post("/api/v1/ai/chat", response_model=ChatResponse)
def chat(request: ChatRequest):
    start = time.perf_counter()
    reply = engine.chat_query(
        request.prompt,
        request.logs or [],
        evidence=request.evidence,
        project_name=request.projectName,
    )
    elapsed = int((time.perf_counter() - start) * 1000)
    return ChatResponse(
        reply=reply,
        model=f"OpsPilot-NeuralTransformer-v2 ({engine.engine_mode})",
        inferenceTimeMs=elapsed,
    )


@app.post("/api/v1/ai/agent", response_model=AgentStepResponse)
def agent_step(request: AgentStepRequest):
    try:
        return agent.step(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Agent step error: {str(e)}")


@app.post("/api/v1/ai/classify", response_model=ClassifyResponse)
def classify(request: ClassifyRequest):
    category, confidence = engine.classify_log_neural(request.logMessage)
    return ClassifyResponse(
        category=category,
        severity=engine.infer_severity(category),
        confidence=round(confidence, 4),
    )


@app.post("/api/v1/ai/classify/batch", response_model=BatchClassifyResponse)
def classify_batch(request: BatchClassifyRequest):
    start = time.perf_counter()
    messages = request.logMessages
    preds = engine.classify_logs_batch(messages)
    items = [
        ClassifyResponse(
            category=cat,
            severity=engine.infer_severity(cat),
            confidence=round(conf, 4),
        )
        for cat, conf in preds
    ]
    elapsed = int((time.perf_counter() - start) * 1000)
    return BatchClassifyResponse(
        results=items,
        engineMode=engine.engine_mode,
        inferenceTimeMs=elapsed,
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8086)
