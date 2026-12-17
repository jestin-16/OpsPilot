FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8086

COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt

COPY model_def.py engine.py service.py agent.py dataset_generator.py fetch_real_datasets.py train_optimal_model.py train_remediation_model.py export_onnx.py retrain_job.py train_complete.py ./
RUN mkdir -p /app/models
COPY data/ ./data/

EXPOSE 8086

HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8086/api/v1/ai/health')" || exit 1

CMD ["python", "-m", "uvicorn", "service:app", "--host", "0.0.0.0", "--port", "8086"]
