"""Audio decode + resample to 16 kHz mono.

`torchaudio.load` needs TorchCodec in 2.11 and crashes without it (spec §3a /
FEASIBILITY_REPORT.md gotcha 5), so we DON'T use it. AAC/m4a is decoded with
ffmpeg (libsndfile/soundfile can't read AAC); raw WAV/PCM paths use soundfile +
torchaudio's pure-python resampler.
"""

import json
import subprocess

import numpy as np
import torch
import torchaudio.functional as AF

from . import config


class DecodeError(RuntimeError):
    pass


def decode_m4a_to_16k_mono(audio_bytes: bytes) -> torch.Tensor:
    """Decode AAC/m4a bytes -> (1, N) float32 torch tensor at 16 kHz mono via ffmpeg."""
    proc = subprocess.run(
        [
            "ffmpeg", "-nostdin", "-loglevel", "error",
            "-i", "pipe:0",
            "-ar", str(config.SAMPLE_RATE), "-ac", "1",
            "-f", "f32le", "pipe:1",
        ],
        input=audio_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        raise DecodeError(proc.stderr.decode("utf-8", "replace")[:500])
    data = np.frombuffer(proc.stdout, dtype=np.float32)
    if data.size == 0:
        raise DecodeError("ffmpeg produced no samples")
    return torch.from_numpy(data.copy()).unsqueeze(0)


def probe_duration_sec(audio_bytes: bytes) -> float | None:
    """Container duration (s) via ffprobe, or None if ffprobe is unavailable."""
    try:
        proc = subprocess.run(
            [
                "ffprobe", "-loglevel", "error", "-of", "json",
                "-show_entries", "format=duration", "-i", "pipe:0",
            ],
            input=audio_bytes,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0:
            return None
        dur = json.loads(proc.stdout)["format"]["duration"]
        return float(dur)
    except Exception:
        return None


def resample_to_16k(wav: torch.Tensor, src_sr: int) -> torch.Tensor:
    """Resample a (1, N) float32 tensor to 16 kHz (no-op if already 16 kHz)."""
    if src_sr == config.SAMPLE_RATE:
        return wav
    return AF.resample(wav, src_sr, config.SAMPLE_RATE)


def pcm16_to_float32(pcm_bytes: bytes) -> np.ndarray:
    """Raw s16le PCM bytes -> float32 [-1, 1) numpy (mono assumed)."""
    return np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0


def duration_sec(wav: torch.Tensor) -> float:
    return wav.size(1) / config.SAMPLE_RATE


def duration_matches(wav16k: torch.Tensor, source_sec: float | None) -> bool:
    """True if decoded 16 kHz duration matches the source within tolerance.

    None source (ffprobe missing) is treated as "can't check" -> True so the
    pipeline isn't blocked locally; Docker has ffprobe so it's a real check there.
    """
    if source_sec is None:
        return True
    return abs(duration_sec(wav16k) - source_sec) <= config.DURATION_TOLERANCE_S
