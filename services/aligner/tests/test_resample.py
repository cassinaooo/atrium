"""Resample correctness: 24 kHz -> 16 kHz preserves duration."""

import numpy as np
import torch

from aligner.audio import duration_sec, resample_to_16k


def test_resample_preserves_duration_within_tolerance():
    src_sr = 24000
    seconds = 5.0
    n = int(src_sr * seconds)
    # A 220 Hz tone — content is irrelevant, duration is what's checked.
    t = np.arange(n, dtype=np.float32) / src_sr
    tone = (0.2 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)
    wav = torch.from_numpy(tone).unsqueeze(0)

    out = resample_to_16k(wav, src_sr)
    assert abs(duration_sec(out) - seconds) <= 0.010


def test_resample_noop_when_already_16k():
    wav = torch.zeros(1, 16000)
    out = resample_to_16k(wav, 16000)
    assert out.size(1) == 16000


def test_duration_sec():
    assert duration_sec(torch.zeros(1, 16000)) == 1.0
    assert duration_sec(torch.zeros(1, 8000)) == 0.5
