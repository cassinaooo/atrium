"""Service orchestration logic — fakes storage + the aligner (no network).

`align_key` now ROUTES by whether a client is waiting:
  - snippet_id+seg present (the /align read-through) → the SAME incremental StreamingAligner
    the /align/stream tee uses, driven over the decoded m4a, so per-sentence rows stream
    out progressively (done=false … then done=true + the canonical object);
  - absent (--backfill / warm-no-client) → the faster offline full-pass (no progressive
    consumer to serve).
"""

import numpy as np

import aligner.config as config
import aligner.service as service


class FakeStorage:
    def __init__(self, exists=False):
        self._exists = exists
        self.calls: list[tuple] = []
        self.manifest = None
        self.alignment = None
        self.ready: list[dict] = []  # every insert_alignment_ready, in order

    def alignment_exists(self, key, offsets_tag, version=1):
        self.calls.append(("exists", key, offsets_tag))
        return self._exists

    def get_audio(self, key):
        self.calls.append(("get_audio", key))
        return b"\x00\x00fake-m4a"

    def put_manifest(self, key, speech_text, sentence_offsets):
        self.manifest = (key, speech_text, sentence_offsets)

    def put_alignment(self, key, payload, offsets_tag, version=1):
        self.alignment = (key, payload, offsets_tag)
        return f"{key}.align.v1.{offsets_tag}.json"

    def insert_alignment_ready(self, snippet_id, seg, key, version=1, sentences=None, done=True, audio_sec=None):
        self.ready.append(
            {"snippet_id": snippet_id, "seg": seg, "key": key, "sentences": sentences, "done": done, "audio_sec": audio_sec}
        )


# --- offline path (no client / --backfill) -------------------------------------


def _patch_offline(monkeypatch, audio_sec=10.0):
    monkeypatch.setattr(service.audiolib, "decode_m4a_to_16k_mono", lambda b: "WAV")
    monkeypatch.setattr(
        service,
        "align_waveform",
        lambda wav, text, offsets: {
            "aligner_version": 1,
            "audio_sec": audio_sec,
            "sentences": [{"i": 0, "start": 0.3, "end": 9.5, "score": 0.95}],
            "words": [{"w": "x", "start": 0.3, "end": 0.5, "score": 0.95}],
            "quality": {"ok": True, "low_conf_from_index": None, "mean_score": 0.95, "span_coverage": 0.95},
            "_timing": {"emit_sec": 2.0, "align_sec": 0.1},
        },
    )


def test_align_key_offline_for_backfill_no_client(monkeypatch):
    """No snippet_id/seg → offline full-pass, writes manifest + alignment, fires NO row."""
    _patch_offline(monkeypatch)
    st = FakeStorage(exists=False)
    out = service.align_key(st, "KEY", "hello world", [0])

    assert out["cached"] is False
    assert st.manifest == ("KEY", "hello world", [0])  # manifest persisted for backfill
    assert st.alignment[0] == "KEY"
    assert "_timing" not in st.alignment[1]  # internal timing stripped from on-disk schema
    assert st.alignment[2] == config.offsets_tag([0])  # pinned to the sentence partition
    assert st.ready == []  # no client waiting → no reactive push


def test_align_key_offline_force_realigns_even_if_exists(monkeypatch):
    _patch_offline(monkeypatch)
    st = FakeStorage(exists=True)
    service.align_key(st, "KEY", "hello", [0], force=True)
    assert st.alignment is not None  # force overrides the existence skip


# --- incremental path (a client is waiting on /align) --------------------------


class FakeStreamingAligner:
    """Finalizes sentence 0 on the 2nd push so the driver emits a progressive done=false
    row BEFORE the final done=true — without loading torch/the real model."""

    def __init__(self, speech_text, sentence_offsets, src_rate=24000, **kw):
        self.sentence_offsets = sentence_offsets
        self.live_events: list[dict] = []
        self.consumed_audio_sec = 0.0
        self._n = 0

    def push_pcm(self, chunk):
        self._n += 1
        self.consumed_audio_sec += 0.5  # ~0.5 s per slice
        if self._n == 2:
            ev = {"i": 0, "start": 0.3, "end": 0.9, "finalized_audio_sec": 1.0}
            self.live_events.append(ev)
            return [ev]
        return []

    def finish(self):
        return {
            "aligner_version": 1,
            "audio_sec": 1.0,
            "sentences": [{"i": 0, "start": 0.3, "end": 0.9, "score": 0.95}],
            "words": [{"w": "hello", "start": 0.3, "end": 0.9, "score": 0.95}],
            "quality": {"ok": True, "low_conf_from_index": None, "mean_score": 0.95, "span_coverage": 0.95},
        }


def _patch_incremental(monkeypatch):
    import torch

    # Decode returns a real 16 kHz wav so the PCM chunker (float32→s16le→slices) runs for
    # real; the alignment engine itself is faked (no model load).
    monkeypatch.setattr(service.audiolib, "decode_m4a_to_16k_mono", lambda b: torch.zeros((1, 16000)))
    monkeypatch.setattr("aligner.streaming.StreamingAligner", FakeStreamingAligner)


def test_align_key_incremental_emits_progressive_then_final_row(monkeypatch):
    """A waiting client gets ≥1 done=false row (cumulative finalized sentences) BEFORE the
    final done=true row + the canonical object — the core of the batch-path unification."""
    _patch_incremental(monkeypatch)
    st = FakeStorage(exists=False)
    out = service.align_key(st, "KEY", "hello world", [0], snippet_id="snip", seg=2)

    assert out["cached"] is False
    assert st.manifest == ("KEY", "hello world", [0])
    # Canonical object written (same content-addressed key as the offline/stream paths).
    assert st.alignment[0] == "KEY"
    assert "_timing" not in st.alignment[1]
    assert st.alignment[2] == config.offsets_tag([0])

    # Progressive delivery: a done=false partial first, a done=true last.
    assert len(st.ready) >= 2
    first, last = st.ready[0], st.ready[-1]
    assert first["done"] is False
    assert first["sentences"] is not None and len(first["sentences"]) >= 1
    # A partial row's audio_sec is processed-SO-FAR, never null (the audio-gate/breathe
    # consume it; seg-82 relies on it being the synth-so-far length).
    assert first["audio_sec"] is not None
    assert last["done"] is True
    assert all(r["snippet_id"] == "snip" and r["seg"] == 2 for r in st.ready)


def test_align_key_incremental_idempotent_when_exists(monkeypatch):
    """Already aligned → no re-align, but still nudge the waiting client (done=true)."""
    _patch_incremental(monkeypatch)
    st = FakeStorage(exists=True)
    out = service.align_key(st, "KEY", "hello", [0], snippet_id="snip", seg=0)

    assert out["cached"] is True
    assert st.alignment is None  # did NOT re-align
    assert len(st.ready) == 1 and st.ready[0]["done"] is True  # nudge only
    assert "get_audio" not in [c[0] for c in st.calls]  # skipped the download+decode
