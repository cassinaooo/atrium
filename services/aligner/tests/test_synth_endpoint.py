"""Co-located /synth orchestration (LOCAL gate).

Imports aligner.app, which pulls torch (service -> align), so this runs in the local
torch venv like test_stream_endpoint / test_service — NOT the torch-free CI job.

Gemini synth and the alignment engine are faked (no Vertex, no Supabase, no torch
EXERCISED), so the test is fast + deterministic while exercising the REAL orchestration:
the PCM tee, the real node encoder subprocess, the streaming response, and the
prime/fallback policy. The byte-identity of the encoder itself is proven separately
(tests/unit/aligner-encoder-parity.test.ts).
"""

import array
import math
import os

os.environ.setdefault("ALIGNER_SKIP_WARM", "1")  # don't load real weights on startup

import pytest
from fastapi.testclient import TestClient

import aligner.app as appmod
from aligner import tts


def sine_pcm(seconds: float, rate: int = 24000, freq: int = 440) -> bytes:
    n = int(seconds * rate)
    a = array.array("h", (int(round(math.sin(2 * math.pi * freq * i / rate) * 12000)) for i in range(n)))
    return a.tobytes()


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(appmod, "_store", lambda: object())  # never really used (align faked)
    return TestClient(appmod.app)


def test_synth_streams_valid_fmp4_and_tees_all_pcm_to_the_aligner(client, monkeypatch):
    pcm = sine_pcm(0.6)
    # Fake Gemini: yield the PCM in a few chunks (exercises the streaming tee).
    chunks = [pcm[i : i + 8000] for i in range(0, len(pcm), 8000)]
    monkeypatch.setattr(tts, "stream_pcm", lambda *a, **k: iter(chunks))

    captured = {}

    def fake_stream_align(storage, audio_key, speech_text, sentence_offsets, pcm_chunks, **kw):
        captured["audio_key"] = audio_key
        captured["speech_text"] = speech_text
        captured["src_rate"] = kw.get("src_rate")
        captured["source"] = kw.get("source")
        captured["pcm_bytes"] = sum(len(c) for c in pcm_chunks)  # drains the tee to completion
        yield {"done": True}

    monkeypatch.setattr(appmod, "stream_align", fake_stream_align)

    res = client.post(
        "/synth",
        json={"audio_key": "abc123", "speech_text": "hello there", "sentence_offsets": [0], "seg": 2},
    )
    assert res.status_code == 200
    body = res.content
    for box in (b"ftyp", b"moov", b"moof", b"mdat"):
        assert box in body, f"missing {box!r}"

    # The aligner saw EXACTLY the synthesized PCM, at the TTS sample rate, tagged source.
    assert captured["audio_key"] == "abc123"
    assert captured["speech_text"] == "hello there"
    assert captured["src_rate"] == tts.TTS_SAMPLE_RATE
    assert captured["source"] == "synth"
    assert captured["pcm_bytes"] == len(pcm)


def test_synth_returns_502_when_synth_yields_no_audio(client, monkeypatch):
    # Empty synth → encoder gets zero PCM → exits non-zero → no fragment → 502 (relay falls
    # back to local synth). Guards HARD #5: never a silent 200.
    monkeypatch.setattr(tts, "stream_pcm", lambda *a, **k: iter(()))
    monkeypatch.setattr(appmod, "stream_align", lambda *a, **k: iter(()))

    res = client.post(
        "/synth",
        json={"audio_key": "empty", "speech_text": "x", "sentence_offsets": [0]},
    )
    assert res.status_code == 502


def test_synth_returns_502_when_synth_raises_before_audio(client, monkeypatch):
    def boom(*a, **k):
        raise tts.SynthError("vertex down")
        yield  # pragma: no cover — makes this a generator

    monkeypatch.setattr(tts, "stream_pcm", boom)
    monkeypatch.setattr(appmod, "stream_align", lambda *a, **k: iter(()))

    res = client.post(
        "/synth",
        json={"audio_key": "boom", "speech_text": "x", "sentence_offsets": [0]},
    )
    assert res.status_code == 502
