#!/usr/bin/env python
"""Synthesize a short real Gemini-TTS fixture for the alignment tests/bench.

Uses Vertex (the same model/voice as prod TTS) — NOT prod Supabase storage — so it
honors the "keep the prod key off this VM" constraint while giving the tests real
acoustic audio to align. Auth via the local `gcloud` identity (Application Default
Credentials), token minted with `gcloud auth print-access-token`.

Outputs (to --out, default /home/claude/aligner-fixtures, OUTSIDE the repo so the
multi-MB binaries are never committed):
  big.pcm        raw s16le 24 kHz mono PCM (as the model returns it)
  big.16k.wav    decoded to 16 kHz mono (torchaudio resample — no ffmpeg)
  meta.json      { spoken_text, sentence_offsets, sentences, sr_in }

Usage:
  python -m bench.make_fixture --sentences 5 \
      --src ../../prototypes/forced-alignment/sentences.json
"""

import argparse
import base64
import json
import os
import subprocess
import sys

import httpx
import numpy as np
import soundfile as sf
import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from aligner.audio import resample_to_16k  # noqa: E402

MODEL = "gemini-3.1-flash-tts-preview"
VOICE = "Orion"
LOCATION = "us-central1"
PROJECT = os.environ.get("VERTEX_PROJECT_ID", "reader-app-496702")
SR_IN = 24000


def access_token() -> str:
    return subprocess.run(
        ["gcloud", "auth", "print-access-token"],
        check=True, stdout=subprocess.PIPE, text=True,
    ).stdout.strip()


def synth_pcm(text: str) -> bytes:
    url = (
        f"https://{LOCATION}-aiplatform.googleapis.com/v1/projects/{PROJECT}"
        f"/locations/{LOCATION}/publishers/google/models/{MODEL}:generateContent"
    )
    body = {
        "contents": [{"role": "user", "parts": [{"text": text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICE}}},
        },
    }
    r = httpx.post(
        url,
        headers={"Authorization": f"Bearer {access_token()}", "Content-Type": "application/json"},
        json=body,
        timeout=300,
    )
    r.raise_for_status()
    data = r.json()["candidates"][0]["content"]["parts"][0]["inlineData"]["data"]
    return base64.b64decode(data)


def build_spoken(sentences: list[dict]) -> tuple[str, list[int]]:
    """Join sentence texts with a single space; record each start char offset."""
    parts, offsets, pos = [], [], 0
    for s in sentences:
        offsets.append(pos)
        parts.append(s["text"])
        pos += len(s["text"]) + 1  # + the joining space
    return " ".join(parts), offsets


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sentences", type=int, default=5)
    ap.add_argument("--src", default=os.path.join(
        os.path.dirname(__file__), "..", "..", "..",
        "prototypes", "forced-alignment", "sentences.json"))
    ap.add_argument("--out", default="/home/claude/aligner-fixtures")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    src = json.load(open(args.src))[: args.sentences]
    spoken, offsets = build_spoken(src)
    print(f"synthesizing {len(src)} sentences, {len(spoken)} chars ...", flush=True)

    pcm = synth_pcm(spoken)
    open(os.path.join(args.out, "big.pcm"), "wb").write(pcm)

    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    wav16 = resample_to_16k(torch.from_numpy(audio.copy()).unsqueeze(0), SR_IN)
    sf.write(os.path.join(args.out, "big.16k.wav"), wav16.squeeze(0).numpy(), 16000)

    json.dump(
        {"spoken_text": spoken, "sentence_offsets": offsets, "sentences": src, "sr_in": SR_IN},
        open(os.path.join(args.out, "meta.json"), "w"), indent=2,
    )
    dur = wav16.size(1) / 16000
    print(f"wrote fixture to {args.out}  ({dur:.1f}s @ 16k, {len(pcm)} PCM bytes)")


if __name__ == "__main__":
    main()
