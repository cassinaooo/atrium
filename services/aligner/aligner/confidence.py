"""Confidence quality gate — the TTS "audio ≠ text" / tail-truncation detector.

The PoC found per-word alignment scores cleanly separate good audio (≈0.96) from
audio that doesn't match the text (≈0.01), and that Gemini's long single calls
sometimes truncate/garble the TAIL despite finishReason STOP. So we flag the first
sentence of a trailing low-confidence run; the client renders real times for the
sentences before it and falls back to the estimate from there on.
"""

from . import config


def quality_gate(sentences: list[dict], word_times: list[dict], audio_sec: float) -> dict:
    """Return {ok, low_conf_from_index, mean_score, span_coverage}.

    - `low_conf_from_index`: index of the first sentence in the TRAILING run whose
      score is below the floor; null when nothing is flagged.
    - Also flags when the aligned span covers far less of the audio than expected
      (text and audio disagree on length) — estimate the whole paragraph then.
    """
    scored = [w["score"] for w in word_times if w.get("score") is not None]
    mean_score = round(sum(scored) / len(scored), 3) if scored else 0.0

    span_end = max((w["end"] for w in word_times if w.get("end") is not None), default=0.0)
    coverage = round(span_end / audio_sec, 3) if audio_sec > 0 else 0.0

    # Walk sentences from the END; the trailing low-confidence run is the suspect
    # tail. A sentence with no score (empty/punctuation slice) is transparent — it
    # neither starts nor breaks the run.
    low_from: int | None = None
    run_len = 0
    for s in reversed(sentences):
        score = s.get("score")
        if score is None:
            continue
        if score < config.CONFIDENCE_FLOOR:
            low_from = s["i"]
            run_len += 1
        else:
            break

    ok = True
    if run_len >= config.LOW_CONF_RUN and low_from is not None:
        ok = False
    if coverage < config.MIN_SPAN_COVERAGE:
        # Length disagreement — distrust the paragraph. Keep an already-found
        # trailing-run index (the tail is the suspect part); otherwise estimate
        # from the start.
        ok = False
        low_from = low_from if low_from is not None else 0

    return {
        "ok": ok,
        "low_conf_from_index": low_from if not ok else None,
        "mean_score": mean_score,
        "span_coverage": coverage,
    }
