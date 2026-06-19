"""Lazy, cached load of the int8 wav2vec2 model + its label vocabulary.

Loaded once per process (the model is ~360 MB of weights; reloading per request
would dominate latency). Quantized to int8 dynamic on the Linear layers — the
PoC's measured RTF ~5 at paragraph lengths (poc3.py / poc23.py) comes from this.
"""

import os
from functools import lru_cache

import torch
import torch.nn as nn
import torchaudio

from .config import MODEL_PIPELINE

# Bound CPU threads so a Cloud Run instance with many vCPUs doesn't oversubscribe
# (the forward pass is the cost; 4 threads was the PoC's sweet spot). Override via
# ALIGNER_THREADS.
_THREADS = int(os.environ.get("ALIGNER_THREADS", "4"))
torch.set_num_threads(_THREADS)


@lru_cache(maxsize=1)
def load_model():
    """Return (model, labels, char->index dict). Cached for the process lifetime."""
    bundle = getattr(torchaudio.pipelines, MODEL_PIPELINE)
    model = torch.quantization.quantize_dynamic(
        bundle.get_model().eval(), {nn.Linear}, dtype=torch.qint8
    )
    labels = bundle.get_labels()
    char_index = {c: i for i, c in enumerate(labels)}
    return model, labels, char_index


def warm() -> None:
    """Force the weights to load (used at container build / startup)."""
    load_model()
