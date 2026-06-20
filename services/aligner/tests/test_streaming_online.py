"""Torch-free proofs for the INCREMENTAL online-Viterbi (Phase 2 live producer).

`test_streaming.py` proves the offline-REPLAY primitives equal a full pass but needs
the audio fixture (torch). The live Phase-2 producer feeds emission frames ONE AT A
TIME and commits at a fixed lag without ever re-running the DP from frame 0 — that
incremental machinery (`OnlineViterbi`) is pure numpy, so it's provable here in CI
against the offline oracle using a SYNTHETIC emission matrix. Equivalence is a
property of the DP recurrence, independent of whether the emission is realistic, so a
random log-softmax matrix is a valid oracle: incremental commit MUST byte-equal
`online_committed_ends` / `offline_token_bounds` on the same matrix.
"""

import numpy as np

from aligner.config import COMMIT_LAG_FRAMES
from aligner.streaming import (
    BLANK,
    OnlineViterbi,
    offline_token_bounds,
    online_committed_ends,
)


def _logsoftmax(logits: np.ndarray) -> np.ndarray:
    m = logits.max(axis=1, keepdims=True)
    return logits - (m + np.log(np.exp(logits - m).sum(axis=1, keepdims=True)))


def _random_emission(T: int, V: int, seed: int) -> np.ndarray:
    """A purely random log-softmax matrix — the frontier wanders, so this is a valid
    oracle ONLY for memory/valve mechanics, not for live lag-commit (which, like real
    speech, needs a monotonic frontier)."""
    rng = np.random.default_rng(seed)
    return _logsoftmax(rng.standard_normal((T, V)).astype(np.float64))


def _tokens(n: int, V: int, seed: int) -> list[int]:
    """A token-id sequence in [1, V) (0 is the CTC blank, never a token)."""
    rng = np.random.default_rng(seed)
    return [int(rng.integers(1, V)) for _ in range(n)]


def _aligned_emission(
    tokens: list[int], V: int, seed: int, fpt: int = 8, gap: int = 2, tail: int = 0
) -> np.ndarray:
    """A REALISTIC emission: each token laid out in its own contiguous frame slot with
    blank gaps between — so the best CTC path advances monotonically (a stand-in for
    speech actually pronouncing the tokens in order). This is what makes the fixed-lag
    live commit well-defined and equal to the offline pass, exactly as on real audio.
    """
    rng = np.random.default_rng(seed)
    slots: list[int] = []  # active label per frame
    slots.extend([BLANK] * gap)
    for tok in tokens:
        slots.extend([tok] * fpt)
        slots.extend([BLANK] * gap)
    slots.extend([BLANK] * tail)
    T = len(slots)
    logits = 0.01 * rng.standard_normal((T, V)).astype(np.float64)
    for t, lab in enumerate(slots):
        logits[t, lab] += 10.0  # dominant — forces the path through the slot layout
    return _logsoftmax(logits)


def _replay(E: np.ndarray, tokens: list[int], lag: int, max_window=None) -> OnlineViterbi:
    ov = OnlineViterbi(tokens, lag_frames=lag, max_window_frames=max_window)
    for t in range(E.shape[0]):
        ov.push_frame(E[t])
    ov.finish()
    return ov


def test_incremental_commit_equals_online_committed_ends():
    """Frame-at-a-time commit byte-equals the proven offline-replay commit (poc3)."""
    V = 30
    tokens = _tokens(50, V, seed=1)
    E = _aligned_emission(tokens, V, seed=2)

    ov = _replay(E, tokens, COMMIT_LAG_FRAMES)
    inc = ov.committed_bounds()  # token -> (first, last)
    ref_ends = online_committed_ends(E, tokens, COMMIT_LAG_FRAMES)  # token -> end

    assert set(inc.keys()) == set(ref_ends.keys())
    for u, (_first, last) in inc.items():
        assert last == ref_ends[u], (u, last, ref_ends[u])


def test_incremental_bounds_equal_offline_token_bounds():
    """Committed (first,last) match the offline forced-alignment bounds exactly."""
    V = 28
    tokens = _tokens(40, V, seed=5)
    E = _aligned_emission(tokens, V, seed=6)

    ov = _replay(E, tokens, COMMIT_LAG_FRAMES)
    inc = ov.committed_bounds()
    off = offline_token_bounds(E, tokens)

    # Every token the offline pass placed is committed with the SAME span.
    for u, (a, b) in off.items():
        assert u in inc, u
        assert inc[u] == (a, b), (u, inc[u], (a, b))


def test_newly_committed_returned_incrementally_and_monotonically():
    """push_frame reports each token's commit exactly once, in token order."""
    V = 26
    tokens = _tokens(30, V, seed=11)
    E = _aligned_emission(tokens, V, seed=12)

    ov = OnlineViterbi(tokens, lag_frames=COMMIT_LAG_FRAMES)
    seen: list[int] = []
    for t in range(E.shape[0]):
        seen.extend(ov.push_frame(E[t]))
    seen.extend(ov.finish())

    # Each token committed once; commit order is non-decreasing token index.
    assert len(seen) == len(set(seen))
    assert seen == sorted(seen)
    assert set(seen) == set(offline_token_bounds(E, tokens).keys())


def test_memory_is_bounded_by_lag_not_total_frames():
    """Retained backpointer columns stay O(lag), not O(T) — the streaming guarantee.

    A 10× longer paragraph (10× the tokens at the same per-token frame density) must
    NOT retain 10× the columns: peak retention is a function of the commit lag + token
    spacing, never the stream length (poc3: "O(L) memory if committed columns are
    discarded"). A long blank tail must also not accumulate.
    """
    V = 30
    lag = COMMIT_LAG_FRAMES

    short_tokens = _tokens(30, V, 21)
    long_tokens = _tokens(300, V, 21)
    short = _replay(_aligned_emission(short_tokens, V, seed=22, tail=200), short_tokens, lag)
    long = _replay(_aligned_emission(long_tokens, V, seed=22, tail=2000), long_tokens, lag)

    assert long.peak_retained_columns <= short.peak_retained_columns * 2


def test_synthetic_commit_cap_bounds_window_on_a_run_on():
    """With a hard max window, retention can't grow unbounded even if nothing commits
    naturally (the run-on-paragraph safety valve)."""
    V = 30
    tokens = _tokens(60, V, seed=31)
    cap = 50
    ov = _replay(_random_emission(2000, V, seed=32), tokens, COMMIT_LAG_FRAMES, max_window=cap)
    assert ov.peak_retained_columns <= cap + 2  # cap + a small slop for the in-flight frame
