"""Accuracy gate (BLOCKING): aligned sentence starts vs real acoustic pauses.

The spec's gate is median sentence-start error < 120 ms (target ~16 ms) vs the
repo's `scripts/audio-boundaries.mjs` pauses. That script decodes in Chromium; to
keep this a pure-Python gate we detect inter-sentence pauses by RMS here — the same
"find the silences" measurement, no model involved — and compare. 120 ms is a
generous regression guard; a faithful port lands far under it.
"""

import resource

import numpy as np

from aligner.align import align_waveform


def _rms_pauses(audio: np.ndarray, sr: int = 16000, min_gap_s: float = 0.30):
    """Return (start, end) seconds of low-energy stretches >= min_gap_s."""
    hop = int(0.010 * sr)  # 10 ms
    win = int(0.025 * sr)  # 25 ms
    frames = []
    for i in range(0, len(audio) - win, hop):
        seg = audio[i : i + win]
        frames.append(np.sqrt(np.mean(seg * seg) + 1e-12))
    rms = np.array(frames)
    thresh = 0.12 * np.median(rms[rms > 0]) if np.any(rms > 0) else 0.0
    silent = rms < max(thresh, 1e-4)

    pauses, run_start = [], None
    for i, s in enumerate(silent):
        if s and run_start is None:
            run_start = i
        elif not s and run_start is not None:
            if (i - run_start) * 0.010 >= min_gap_s:
                pauses.append((run_start * 0.010, i * 0.010))
            run_start = None
    return pauses


def _nearest_pause_error(t: float, pauses) -> float:
    """Distance (s) from time t to the nearest pause interval (0 if inside it)."""
    best = float("inf")
    for a, b in pauses:
        d = 0.0 if a <= t <= b else min(abs(t - a), abs(t - b))
        best = min(best, d)
    return best


def test_accuracy_gate(fixture):
    res = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])
    pauses = _rms_pauses(fixture["audio"])
    assert pauses, "no acoustic pauses detected — bad fixture/threshold"

    # Sentence starts (skip sentence 0 — no preceding inter-sentence pause).
    starts = [s["start"] for s in res["sentences"][1:] if s["start"] is not None]
    errors = [_nearest_pause_error(t, pauses) * 1000 for t in starts]
    assert errors

    median = float(np.median(errors))
    p90 = float(np.percentile(errors, 90))
    mx = float(max(errors))
    rtf = res["audio_sec"] / (res["_timing"]["emit_sec"] + res["_timing"]["align_sec"])
    peak_ram_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024

    print(
        f"\nACCURACY: median={median:.0f}ms p90={p90:.0f}ms max={mx:.0f}ms "
        f"(n={len(errors)}) | RTF={rtf:.1f} peak_ram={peak_ram_mb:.0f}MB | "
        f"pauses={len(pauses)}"
    )
    assert median < 120, f"median sentence-start error {median:.0f}ms exceeds 120ms gate"
