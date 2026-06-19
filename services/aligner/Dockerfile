# Forced-alignment service — CPU-only, Cloud Run-ready. Weights baked in.
FROM python:3.11-slim

# ffmpeg: AAC/m4a decode to 16 kHz mono (libsndfile/soundfile can't read AAC, and
# torchaudio.load needs TorchCodec which we don't ship — see audio.py / spec §3a).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    ALIGNER_THREADS=4 \
    PYTHONPATH=/app \
    TORCH_HOME=/app/.torch

# Torch first (CPU wheel index), then the rest from PyPI — layered so a dep bump
# doesn't re-download the ~190 MB torch wheel.
COPY requirements-torch.txt .
RUN pip install -r requirements-torch.txt --index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY aligner ./aligner
COPY warm_model.py .

# Bake the model weights into the image so a cold instance never downloads them.
RUN python warm_model.py

# Cloud Run injects $PORT (default 8080). One worker — the model is big and the
# forward pass is multi-threaded already (ALIGNER_THREADS); scale via instances.
ENV PORT=8080
CMD exec uvicorn aligner.app:app --host 0.0.0.0 --port ${PORT}
