"""Audio decode + resample to 16 kHz mono.

`torchaudio.load` needs TorchCodec in 2.11 and crashes without it (spec §3a /
FEASIBILITY_REPORT.md gotcha 5), so we DON'T use it. AAC/m4a is decoded with
ffmpeg (libsndfile/soundfile can't read AAC); raw WAV/PCM paths use soundfile +
torchaudio's pure-python resampler.
"""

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


def resample_to_16k(wav: torch.Tensor, src_sr: int) -> torch.Tensor:
    """Resample a (1, N) float32 tensor to 16 kHz (no-op if already 16 kHz)."""
    if src_sr == config.SAMPLE_RATE:
        return wav
    return AF.resample(wav, src_sr, config.SAMPLE_RATE)


def pcm16_to_float32(pcm_bytes: bytes) -> np.ndarray:
    """Raw s16le PCM bytes -> float32 [-1, 1) numpy (mono assumed)."""
    return np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0


def float32_to_pcm16(wav) -> bytes:
    """(1, N) float32 wav (torch tensor OR numpy) -> raw s16le PCM bytes.

    The inverse of `pcm16_to_float32`, so a DECODED m4a can be fed to the streaming
    aligner exactly like the live 24 kHz tee — the batch `/align` path slices these
    bytes and pushes them through the SAME StreamingAligner the cold-synth tee uses
    (services unify). Pure numpy (no torch import) so callers that already hold a
    decoded array stay torch-light; a torch tensor is accepted via its numpy view.
    """
    arr = wav.detach().cpu().numpy() if hasattr(wav, "detach") else np.asarray(wav, dtype=np.float32)
    arr = arr.reshape(-1)
    # 32767 (not 32768) so a +1.0 sample can't overflow int16; the asymmetry is far
    # below alignment precision and matches what the live s16le tee already carries.
    return (np.clip(arr, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()


def duration_sec(wav: torch.Tensor) -> float:
    return wav.size(1) / config.SAMPLE_RATE
