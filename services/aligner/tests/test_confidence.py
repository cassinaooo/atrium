"""Confidence gate — synthetic (no torch/audio needed)."""

from aligner.confidence import quality_gate


def _sent(i, score):
    return {"i": i, "start": float(i), "end": float(i) + 0.9, "score": score}


def _words(scores, dt=0.2):
    out, t = [], 0.0
    for s in scores:
        out.append({"w": "x", "start": round(t, 3), "end": round(t + dt, 3), "score": s})
        t += dt
    return out


def test_all_good_audio_passes():
    sents = [_sent(i, 0.96) for i in range(4)]
    words = _words([0.96] * 20)
    q = quality_gate(sents, words, audio_sec=4.0)
    assert q["ok"] is True
    assert q["low_conf_from_index"] is None
    assert q["mean_score"] > 0.9


def test_truncated_tail_flags_first_bad_sentence():
    # Good prefix, garbled tail (the observed Gemini long-call truncation). The
    # forced aligner still spans the whole clip, so coverage is fine — this
    # isolates the trailing low-confidence-run logic (audio_sec ≈ span end).
    sents = [_sent(0, 0.95), _sent(1, 0.94), _sent(2, 0.02), _sent(3, 0.01)]
    words = _words([0.95] * 10 + [0.02] * 6)  # 16 words × 0.2s = 3.2s span
    q = quality_gate(sents, words, audio_sec=3.2)
    assert q["ok"] is False
    assert q["low_conf_from_index"] == 2  # first sentence of the trailing bad run


def test_low_span_coverage_distrusts_whole_paragraph():
    # Words end at 2s but audio is 10s — text and audio disagree on length.
    sents = [_sent(0, 0.95)]
    words = _words([0.95] * 10, dt=0.2)  # span ends at 2.0s
    q = quality_gate(sents, words, audio_sec=10.0)
    assert q["ok"] is False
    assert q["low_conf_from_index"] == 0


def test_empty_sentence_is_transparent_to_the_run():
    # A no-score (punctuation-only) sentence between good ones must not trip it.
    sents = [_sent(0, 0.95), {"i": 1, "start": None, "end": None, "score": None}, _sent(2, 0.95)]
    words = _words([0.95] * 8)  # 8 × 0.2s = 1.6s span
    q = quality_gate(sents, words, audio_sec=1.6)
    assert q["ok"] is True
