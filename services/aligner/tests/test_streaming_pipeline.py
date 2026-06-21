"""Heavy (fixture + torch) proof for the LIVE StreamingAligner pipeline.

Feeds the real 24 kHz Gemini-TTS PCM into `StreamingAligner` in chunks — exactly as
the TTS route tees it — and asserts in ONE feed (the model forward passes dominate, so
re-feeding per assertion would multiply the runtime): the per-sentence timestamps it
streams out arrive AHEAD of where the playhead would be, the live starts match the final
object, and the final object it writes equals the Phase-1 batch aligner on the same
audio. The frame-by-frame DP is proven in test_streaming{,_online}.py; this is the wiring.
"""

import os

import numpy as np
import pytest

from aligner.align import align_waveform
from aligner.streaming import StreamingAligner

FIXTURE_DIR = os.environ.get("ALIGNER_FIXTURE_DIR", "/home/claude/aligner-fixtures")
SRC_RATE = 24000  # Gemini TTS PCM sample rate


@pytest.fixture(scope="session")
def pcm24() -> bytes:
    path = os.path.join(FIXTURE_DIR, "big.pcm")
    if not os.path.exists(path):
        pytest.skip(f"no 24k PCM fixture at {path}")
    with open(path, "rb") as f:
        return f.read()


def test_streaming_pipeline_end_to_end(fixture, pcm24):
    sa = StreamingAligner(fixture["spoken_text"], fixture["sentence_offsets"], src_rate=SRC_RATE)

    # Feed in real-time-sized chunks, recording each per-sentence event as it streams out.
    step = int(SRC_RATE * 2 * 0.5)  # 0.5 s of s16le PCM per push
    events: list[dict] = []
    for off in range(0, len(pcm24), step):
        events.extend(sa.push_pcm(pcm24[off : off + step]))
    final = sa.finish()

    batch = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])

    # 1) Final object ≈ the Phase-1 batch object (chunked-stream emission vs full-pass
    #    differ sub-frame; poc23 measured median 0 ms / 0 words >50 ms).
    assert len(final["sentences"]) == len(batch["sentences"])
    assert final["quality"]["ok"] == batch["quality"]["ok"]
    diffs = [
        abs(s["start"] - b["start"]) * 1000
        for s, b in zip(final["sentences"], batch["sentences"])
        if s["start"] is not None and b["start"] is not None
    ]
    median = float(np.median(diffs))
    print(f"\nstream-final vs batch sentence starts: median={median:.0f}ms max={max(diffs):.0f}ms")
    assert median <= 30
    assert max(diffs) <= 120

    # 2) Events stream out in sentence order. The LIVE start is a provisional upgrade
    #    (online-Viterbi); after an inter-sentence pause CTC's blank-vs-token boundary is
    #    ambiguous, so the live start can fall back INTO that pause — earlier than (never
    #    meaningfully later than) torchaudio's speech-onset start in the canonical object,
    #    bounded by the pause length. The `done` row's refetch then refines it to the exact
    #    canonical time. So we assert the live value LEADS the canonical and stays within a
    #    pause's worth of it — NOT byte-equality (which would wrongly demand the online DP
    #    and torchaudio break silence ties identically).
    assert [e["i"] for e in events] == sorted(e["i"] for e in events)
    final_start = {s["i"]: s["start"] for s in final["sentences"]}
    lead_diffs = []
    for e in events:
        fs = final_start.get(e["i"])
        if fs is None:
            continue
        assert e["start"] <= fs + 0.06, (e["i"], e["start"], fs)  # leads or matches, never lags
        lead_diffs.append(fs - e["start"])
    print(f"live lead-into-pause: median={np.median(lead_diffs):.2f}s max={max(lead_diffs):.2f}s")
    assert max(lead_diffs) <= 1.0  # bounded by the inter-sentence pause

    # 3) Each sentence finalizes within a bounded margin of its OWN audio END (≈ commit
    #    lag + one emit chunk), independent of how long the sentence is — so for any synth
    #    faster than realtime the finalized timestamp lands ahead of the playhead.
    final_end = {s["i"]: s["end"] for s in final["sentences"]}
    margins = [
        e["finalized_audio_sec"] - final_end[e["i"]]
        for e in events
        if final_end.get(e["i"]) is not None
    ]
    assert margins, "expected sentences to finalize live"
    print(f"finalize-after-own-END margin: median={np.median(margins):.2f}s max={max(margins):.2f}s")
    # commit lag (0.2s) + one 5s emit chunk + 0.5s push granularity, with headroom.
    assert max(margins) <= 8.0


def test_stored_m4a_path_matches_offline(fixture):
    """The unified batch /align path: feed the DECODED m4a (16 kHz s16le PCM, via the real
    `_pcm16_chunks` slicer) through the SAME StreamingAligner the live tee uses, and prove
    its final object equals the offline full-pass. This is what makes routing /align
    through the streaming engine safe — the cached object is unchanged (no version bump),
    only the delivery becomes progressive. At src_rate=16000 the aligner's resample is a
    no-op, so the only added noise vs offline is the s16le round-trip (negligible)."""
    from aligner.service import _pcm16_chunks  # exercises the actual batch-path slicer

    sa = StreamingAligner(fixture["spoken_text"], fixture["sentence_offsets"], src_rate=16000)
    finalized: list[dict] = []
    for chunk in _pcm16_chunks(fixture["wav"]):
        finalized.extend(sa.push_pcm(chunk))
    final = sa.finish()
    batch = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])

    # Same partition + quality verdict as the offline object…
    assert len(final["sentences"]) == len(batch["sentences"])
    assert final["quality"]["ok"] == batch["quality"]["ok"]
    # …and per-sentence starts within the proven chunked-vs-full margin.
    diffs = [
        abs(s["start"] - b["start"]) * 1000
        for s, b in zip(final["sentences"], batch["sentences"])
        if s["start"] is not None and b["start"] is not None
    ]
    print(f"\nstored-m4a(16k) vs offline starts: median={float(np.median(diffs)):.0f}ms max={max(diffs):.0f}ms")
    assert float(np.median(diffs)) <= 30
    assert max(diffs) <= 120
    # And it DID stream progressively (sentences finalized live, not all at finish()).
    assert finalized, "expected the stored-m4a path to finalize sentences progressively"
