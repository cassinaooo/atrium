"""Service orchestration logic — fakes storage + the aligner (no network/torch)."""

import aligner.config as config
import aligner.service as service


class FakeStorage:
    def __init__(self, exists=False):
        self._exists = exists
        self.calls: list[tuple] = []
        self.manifest = None
        self.alignment = None
        self.ready = None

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

    def insert_alignment_ready(self, snippet_id, seg, key, version=1):
        self.ready = (snippet_id, seg, key)


def _patch_align(monkeypatch, audio_sec=10.0):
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


def test_align_key_writes_manifest_alignment_and_ready_row(monkeypatch):
    _patch_align(monkeypatch)
    st = FakeStorage(exists=False)
    out = service.align_key(st, "KEY", "hello world", [0], snippet_id="snip", seg=2)

    assert out["cached"] is False
    assert st.manifest == ("KEY", "hello world", [0])  # manifest persisted for backfill
    assert st.alignment[0] == "KEY"
    assert "_timing" not in st.alignment[1]  # internal timing stripped from on-disk schema
    # The alignment object is pinned to the sentence partition (offsets_tag), so a
    # re-chunk of the same audio writes to a DIFFERENT object instead of overwriting.
    assert st.alignment[2] == config.offsets_tag([0])
    assert st.ready == ("snip", 2, "KEY")  # reactive push fired


def test_align_key_idempotent_when_exists(monkeypatch):
    _patch_align(monkeypatch)
    st = FakeStorage(exists=True)
    out = service.align_key(st, "KEY", "hello", [0], snippet_id="snip", seg=0)

    assert out["cached"] is True
    assert st.alignment is None  # did NOT re-align
    assert st.ready == ("snip", 0, "KEY")  # still nudges the client to refetch


def test_align_key_force_realigns_even_if_exists(monkeypatch):
    _patch_align(monkeypatch)
    st = FakeStorage(exists=True)
    service.align_key(st, "KEY", "hello", [0], force=True)
    assert st.alignment is not None  # force overrides the existence skip
