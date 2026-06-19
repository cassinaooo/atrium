"""Streaming building blocks: chunked emission + online CTC Viterbi.

Ported from `poc23.py` (frame-aligned chunked/overlapping emission) and `poc3.py`
(online CTC Viterbi with fixed-lag commit). Phase 1 only PROVES these equal an
offline full pass (the tests in test_streaming.py); Phase 2 wires them into a live
synth→aligner stream. Kept pure-ish (numpy + the loaded model) so the proofs run
without any network or audio cache.
"""

import numpy as np
import torch

from . import config
from .model import load_model

BLANK = 0
NEG = -1e30


def emit_full(audio: np.ndarray) -> np.ndarray:
    """Full-pass log-softmax emission for a 1-D float32 audio array."""
    model, _, _ = load_model()
    with torch.inference_mode():
        em, _ = model(torch.from_numpy(audio).unsqueeze(0))
        return torch.log_softmax(em, -1)[0].numpy()


def emit_chunked(audio: np.ndarray, t_total: int, chunk_fr: int, ctx_fr: int) -> np.ndarray:
    """Frame-aligned chunked emission (poc23.emit_chunked).

    Emit the forward pass in overlapping windows, keeping only the core frames
    `[gs:ge]` of each so every global frame is emitted exactly once — as audio
    would arrive in a stream. `ctx_fr` frames of left/right context overlap fix the
    chunk-edge degradation (100 ms = 5 frames suffices; 0 degrades).
    """
    model, _, _ = load_model()
    fr = config.FRAME_SAMPLES
    n = len(audio)
    rows = []
    g = 0
    while g < t_total:
        gs, ge = g, min(t_total, g + chunk_fr)
        ws = max(0, (gs - ctx_fr) * fr)
        we = min(n, (ge + ctx_fr) * fr)
        seg = audio[ws:we]
        with torch.inference_mode():
            em, _ = model(torch.from_numpy(seg).unsqueeze(0))
            E = torch.log_softmax(em, -1)[0].numpy()
        left = gs - ws // fr  # left-context frames actually present
        rows.append(E[left : left + (ge - gs)])
        g = ge
    return np.concatenate(rows, 0)


def _ctc_states(tokens: list[int]):
    """Extended CTC state labels + skip-permission mask (poc3/poc23)."""
    U = len(tokens)
    S = 2 * U + 1
    lab = np.zeros(S, dtype=np.int64)
    lab[1::2] = tokens
    skip = np.zeros(S, dtype=bool)
    for s in range(2, S):
        if s % 2 == 1 and tokens[(s - 1) // 2] != tokens[(s - 3) // 2]:
            skip[s] = True
    return S, lab, skip


def _forward_dp(E: np.ndarray, tokens: list[int]):
    """Run the CTC forward DP; return (backpointers, frontier, dp_final, S)."""
    T = E.shape[0]
    S, lab, skip = _ctc_states(tokens)
    dp = np.full(S, NEG)
    bp = np.zeros((T, S), dtype=np.int8)  # 0=stay, 1=from s-1, 2=skip s-2
    frontier = np.zeros(T, dtype=np.int64)
    dp[0] = E[0, BLANK]
    if S > 1:
        dp[1] = E[0, tokens[0]]
    frontier[0] = int(np.argmax(dp))
    for t in range(1, T):
        bc = np.concatenate(([NEG], dp[:-1]))
        cc = np.concatenate(([NEG, NEG], dp[:-2]))
        cc = np.where(skip, cc, NEG)
        stack = np.vstack([dp, bc, cc])
        choice = np.argmax(stack, 0)
        dp = stack[choice, np.arange(S)] + E[t, lab]
        bp[t] = choice.astype(np.int8)
        frontier[t] = int(np.argmax(dp))
    return bp, frontier, dp, S


def _backtrace(bp: np.ndarray, t_end: int, s_end: int) -> np.ndarray:
    path = np.empty(t_end + 1, dtype=np.int64)
    s = int(s_end)
    for t in range(t_end, -1, -1):
        path[t] = s
        if t > 0:
            s = s - int(bp[t][s])
    return path


def _token_bounds(path: np.ndarray) -> dict:
    """token u -> (first, last) frame where the path occupies state 2u+1."""
    bounds: dict[int, tuple[int, int]] = {}
    for t, s in enumerate(path):
        if s % 2 == 1:
            u = (s - 1) // 2
            prev = bounds.get(u)
            bounds[u] = (prev[0] if prev else t, t)
    return bounds


def offline_token_bounds(E: np.ndarray, tokens: list[int]) -> dict:
    """Offline forced-alignment token bounds (the reference)."""
    bp, _frontier, dp, S = _forward_dp(E, tokens)
    s_fin = S - 1 if dp[S - 1] >= dp[S - 2] else S - 2
    path = _backtrace(bp, E.shape[0] - 1, s_fin)
    return _token_bounds(path)


def online_committed_ends(E: np.ndarray, tokens: list[int], lag_frames: int) -> dict:
    """Fixed-lag online commit (poc3): token u -> committed END frame.

    Commit token u at frame t = final_end(u) + lag by backtracing from the stored
    frontier argmax at t. The proof: these equal the offline ends for lag≥~10.
    """
    bp, frontier, _dp, _S = _forward_dp(E, tokens)
    T = E.shape[0]
    final_bounds = offline_token_bounds(E, tokens)
    committed: dict[int, int] = {}
    for u, (_fa, fe) in final_bounds.items():
        t = min(T - 1, fe + lag_frames)
        path = _backtrace(bp, t, int(frontier[t]))
        bnds = _token_bounds(path)
        if u in bnds:
            committed[u] = bnds[u][1]
    return committed


def word_starts_from_token_bounds(
    bounds: dict, word_spans: list[tuple[int, int]], ratio_sec: float
) -> list[float | None]:
    """Map token bounds -> per-word START seconds, given each word's token span."""
    out: list[float | None] = []
    for a, b in word_spans:
        frames = [bounds[u][0] for u in range(a, b) if u in bounds]
        out.append(frames[0] * ratio_sec if frames else None)
    return out
