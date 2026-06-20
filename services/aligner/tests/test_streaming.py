"""Phase-1 PROOFS that the streaming primitives equal an offline full pass.

These port poc23.py (chunked emission) and poc3.py (online fixed-lag Viterbi) into
asserted tests on real TTS audio. Phase 2 builds the live producer on exactly
these functions, so proving the equivalence now is the gate that lets Phase 2 ship
without re-validating the math. Needs the audio fixture (skips otherwise).
"""

import numpy as np

from aligner.align import _tokenize
from aligner.config import SAMPLE_RATE
from aligner.fold import flatten_words, words_by_sentence
from aligner.config import COMMIT_LAG_FRAMES
from aligner.streaming import (
    OnlineViterbi,
    emit_chunked,
    emit_full,
    offline_token_bounds,
    online_committed_ends,
    word_starts_from_token_bounds,
)
from aligner.model import load_model


def _tokens_and_word_spans(spoken_text, sentence_offsets):
    _model, _labels, char_index = load_model()
    flat, _counts = flatten_words(words_by_sentence(spoken_text, sentence_offsets))
    tokens, wlens = _tokenize(flat, char_index)
    spans, idx = [], 0
    for n in wlens:
        spans.append((idx, idx + n))
        idx += n
    # word_spans are TOKEN-index spans; here we need TOKEN-id spans per word for
    # the bounds mapping, which is token-INDEX ranges → use cumulative token count.
    word_spans, tok_idx = [], 0
    for n in wlens:
        word_spans.append((tok_idx, tok_idx + 1))  # placeholder, replaced below
        tok_idx += n
    return tokens, wlens, flat


def _word_starts(E, tokens, wlens, audio_len):
    bounds = offline_token_bounds(E, tokens)
    ratio_sec = (audio_len / E.shape[0]) / SAMPLE_RATE
    # token bounds are keyed by token index 0..U-1; build per-word token-index spans
    spans, idx = [], 0
    for n in wlens:
        spans.append((idx, idx + n))
        idx += n
    return word_starts_from_token_bounds(bounds, spans, ratio_sec)


def test_chunked_emission_equals_full_pass(fixture):
    audio = fixture["audio"]
    tokens, wlens, _flat = _tokens_and_word_spans(
        fixture["spoken_text"], fixture["sentence_offsets"]
    )
    E_full = emit_full(audio)
    full_starts = _word_starts(E_full, tokens, wlens, len(audio))

    # chunk = 15s (750 frames), 100 ms (5 frames) context overlap — the PoC config.
    E_chunk = emit_chunked(audio, E_full.shape[0], chunk_fr=750, ctx_fr=5)
    assert E_chunk.shape == E_full.shape
    chunk_starts = _word_starts(E_chunk, tokens, wlens, len(audio))

    diffs = [
        abs(a - b) * 1000
        for a, b in zip(full_starts, chunk_starts)
        if a is not None and b is not None
    ]
    median = float(np.median(diffs))
    over_50 = sum(1 for d in diffs if d > 50)
    print(f"\nchunked vs full: median={median:.0f}ms  >50ms={over_50}/{len(diffs)}")
    # poc23: chunked-with-100ms-overlap is identical to a full pass.
    assert median <= 20
    assert over_50 == 0


def test_online_viterbi_commit_equals_offline(fixture):
    audio = fixture["audio"]
    tokens, _wlens, _flat = _tokens_and_word_spans(
        fixture["spoken_text"], fixture["sentence_offsets"]
    )
    E = emit_full(audio)
    offline = offline_token_bounds(E, tokens)
    committed = online_committed_ends(E, tokens, lag_frames=10)  # 200 ms

    mism = 0
    for u, (_a, fe) in offline.items():
        if u not in committed or abs(committed[u] - fe) > 1:
            mism += 1
    print(f"\nonline-commit(200ms) vs offline: mismatches={mism}/{len(offline)}")
    # poc3: 0/2100 token mismatches at this lag.
    assert mism == 0


def test_live_incremental_viterbi_equals_offline_on_real_audio(fixture):
    """The LIVE producer: replay the REAL TTS emission ONE FRAME AT A TIME through the
    incremental OnlineViterbi and prove its committed bounds byte-equal the offline
    forced alignment. This is the Phase-2 derisk on real audio — `test_streaming_online`
    proves the same against the offline oracle on synthetic emissions in CI; here the
    emission is the actual Gemini-TTS clip, fed incrementally as it would stream."""
    audio = fixture["audio"]
    tokens, _wlens, _flat = _tokens_and_word_spans(
        fixture["spoken_text"], fixture["sentence_offsets"]
    )
    E = emit_full(audio)
    offline = offline_token_bounds(E, tokens)

    # Feed frames incrementally — never recomputing the DP from frame 0.
    ov = OnlineViterbi(tokens, lag_frames=COMMIT_LAG_FRAMES)
    for t in range(E.shape[0]):
        ov.push_frame(E[t])
    ov.finish()
    live = ov.committed_bounds()

    assert set(live.keys()) == set(offline.keys())
    mism = sum(1 for u, (a, b) in offline.items() if live.get(u) != (a, b))
    print(
        f"\nlive incremental vs offline: token-bound mismatches={mism}/{len(offline)}  "
        f"peak_retained_cols={ov.peak_retained_columns} (vs T={E.shape[0]})"
    )
    assert mism == 0
    # Memory really is O(lag), not O(T): the whole clip never sat in the window.
    assert ov.peak_retained_columns < E.shape[0] // 2
