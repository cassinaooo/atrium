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


class OnlineViterbi:
    """Incremental, frame-at-a-time CTC forward DP with fixed-lag commit (poc3, live).

    The Phase-1 `online_committed_ends` REPLAYS the full offline DP then derives the
    committed times — a proof, not a live producer. This class does the same DP but
    **incrementally**: it carries the `dp` log-prob vector across single-frame
    `push_frame` calls (never recomputing from frame 0), retains only the backpointer
    columns it still needs to backtrace, and commits each token's (first,last) frame
    once the playhead is `lag_frames` past it — discarding committed columns so memory
    stays O(lag), not O(T) (spec §4a: "O(states)/frame DP, O(lag) memory, no prefix
    re-alignment").

    Because the full transcript is known up front, the CTC state lattice (2U+1 states)
    is FIXED — so this is pure numpy (no torch), and the committed bounds byte-equal
    the offline forced alignment (proven in test_streaming_online.py against the same
    `offline_token_bounds` / `online_committed_ends` oracle the fixture tests use).

    `max_window_frames` is the run-on-paragraph safety valve (spec §5): if nothing
    commits naturally for that many frames (no pause / sentence boundary), force a
    commit so the retained window — and memory — can't grow unbounded.
    """

    def __init__(
        self,
        tokens: list[int],
        lag_frames: int = config.COMMIT_LAG_FRAMES,
        max_window_frames: int | None = None,
    ):
        self.tokens = tokens
        self.lag = int(lag_frames)
        self.max_window = max_window_frames
        self.S, self._lab, self._skip = _ctc_states(tokens)

        self._dp: np.ndarray | None = None
        self._t = -1  # index of the last frame pushed (global)
        # Retained backpointer + frontier columns for frames [_off .. _t]; everything
        # before _off is committed and pinned, so it's discarded.
        self._bp: list[np.ndarray] = []
        self._frontier: list[int] = []
        self._off = 0
        self._committed: dict[int, tuple[int, int]] = {}
        self._next_token = 0  # smallest not-yet-committed token index
        self.peak_retained_columns = 0

    # -- public API --------------------------------------------------------
    def push_frame(self, e_row: np.ndarray) -> list[int]:
        """Advance one emission frame; return token indices newly committed this frame."""
        self._t += 1
        if self._dp is None:
            dp = np.full(self.S, NEG)
            dp[0] = e_row[BLANK]
            if self.S > 1:
                dp[1] = e_row[self.tokens[0]]
            self._dp = dp
            self._bp.append(np.zeros(self.S, dtype=np.int8))  # frame 0: no predecessor
        else:
            dp = self._dp
            bc = np.concatenate(([NEG], dp[:-1]))
            cc = np.concatenate(([NEG, NEG], dp[:-2]))
            cc = np.where(self._skip, cc, NEG)
            stack = np.vstack([dp, bc, cc])
            choice = np.argmax(stack, 0)
            self._dp = stack[choice, np.arange(self.S)] + e_row[self._lab]
            self._bp.append(choice.astype(np.int8))
        self._frontier.append(int(np.argmax(self._dp)))
        if len(self._bp) > self.peak_retained_columns:
            self.peak_retained_columns = len(self._bp)
        return self._commit(final=False)

    def finish(self) -> list[int]:
        """Flush: commit every remaining token from the final frontier (no lag wait).

        Mirrors `online_committed_ends`' `min(T-1, fe+lag)` clamp for the tail tokens
        that never get `lag` frames of lookahead before the stream ends.
        """
        if self._dp is None:
            return []
        return self._commit(final=True)

    def committed_bounds(self) -> dict[int, tuple[int, int]]:
        """token index -> (first, last) committed emission frame."""
        return dict(self._committed)

    # -- internals ---------------------------------------------------------
    def _backtrace_bounds(self) -> dict[int, tuple[int, int]]:
        """Token (first,last) frames along the best path from the current frontier,
        down to the retained window start `_off`."""
        s = self._frontier[self._t - self._off]
        bounds: dict[int, tuple[int, int]] = {}
        for f in range(self._t, self._off - 1, -1):
            if s % 2 == 1:
                u = (s - 1) // 2
                prev = bounds.get(u)
                # Walking backwards: f is the EARLIER frame, so it's the new `first`.
                bounds[u] = (f, prev[1] if prev else f)
            if f > self._off:
                s = s - int(self._bp[f - self._off][s])
        return bounds

    def _commit(self, final: bool) -> list[int]:
        bounds = self._backtrace_bounds()
        horizon = self._t if final else self._t - self.lag
        U = len(self.tokens)

        newly: list[int] = []
        u = self._next_token
        while u < U and u in bounds and bounds[u][1] <= horizon:
            self._committed[u] = bounds[u]
            newly.append(u)
            u += 1
        self._next_token = u
        if newly:
            # Pin the window at the last committed token's end frame: the best path
            # can't dip below that state again, so earlier columns are dead.
            self._discard_before(self._committed[newly[-1]][1])

        if self._next_token >= U:
            # All tokens committed — no backpointers left to need.
            self._discard_before(self._t)
        elif self.max_window is not None and (self._t - self._off) > self.max_window:
            # Run-on safety valve (spec §5): nothing committed for `max_window` frames
            # (no pause / sentence boundary). Force the oldest tokens out — best-effort
            # bounds — so memory stays bounded. The caller's confidence gate / batch
            # backstop covers the approximation.
            force_off = self._t - self.max_window
            while self._next_token < U:
                b = bounds.get(self._next_token)
                if b is not None and b[0] >= force_off:
                    break  # still starts inside the window we're keeping
                self._committed[self._next_token] = b if b is not None else (force_off, force_off)
                newly.append(self._next_token)
                self._next_token += 1
            self._discard_before(force_off)
        return newly

    def _discard_before(self, frame: int) -> None:
        if frame <= self._off:
            return
        drop = frame - self._off
        self._bp = self._bp[drop:]
        self._frontier = self._frontier[drop:]
        self._off = frame
