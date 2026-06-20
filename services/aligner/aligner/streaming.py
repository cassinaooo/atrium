"""Streaming building blocks: chunked emission + online CTC Viterbi.

Ported from `poc23.py` (frame-aligned chunked/overlapping emission) and `poc3.py`
(online CTC Viterbi with fixed-lag commit). Phase 1 only PROVES these equal an
offline full pass (test_streaming.py); Phase 2 wires them into a live synth→aligner
stream via `StreamingAligner`.

The CTC forward DP + fixed-lag commit (`OnlineViterbi` and friends) are PURE NUMPY —
torch is imported lazily inside the emission/pipeline functions only, so the DP is
importable (and CI-testable) without torch (test_streaming_online.py).
"""

import numpy as np

from . import config

BLANK = 0
NEG = -1e30


def emit_full(audio: np.ndarray) -> np.ndarray:
    """Full-pass log-softmax emission for a 1-D float32 audio array."""
    import torch

    from .model import load_model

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
    import torch

    from .model import load_model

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


class StreamingAligner:
    """Live PCM → emission → online-Viterbi → per-sentence timestamps (spec §4a).

    Wires the streaming primitives into the actual producer the TTS route tees to:
    24 kHz PCM is appended as Gemini synthesizes it; the aligner resamples to 16 kHz,
    emits frames in overlapping chunks (CHUNK_OVERLAP_MS context — proven == full pass),
    feeds each into `OnlineViterbi`, and EMITS each sentence's `{i, start, end}` the
    instant its last token commits (~COMMIT_LAG_MS behind the audio frontier). Because
    synth runs ~4× realtime, those finalize far ahead of the playhead.

    At `finish()` it builds the canonical v1 object from its ACCUMULATED emission via the
    SAME offline scorer/confidence gate the batch aligner uses (`align_from_emission`) —
    so the cached object is byte-for-byte what a Phase-1 batch hit would have produced
    (the warm-path guarantee), at no extra forward pass. The per-frame emission vocab is
    tiny (~32), so retaining the whole emission costs ~1 MB for a 180 s paragraph; the
    O(lag) memory guarantee that matters is the DP's, which `OnlineViterbi` keeps.
    """

    def __init__(
        self,
        speech_text: str,
        sentence_offsets: list[int],
        src_rate: int = 24000,
        chunk_frames: int | None = None,
        max_window_frames: int | None = None,
    ):
        # Import here so the module stays torch-free for the pure-DP CI tests.
        from .align import prepare_transcript

        self.speech_text = speech_text
        self.sentence_offsets = sentence_offsets
        self.src_rate = src_rate
        self.chunk_frames = chunk_frames or config.STREAM_CHUNK_FRAMES
        self.ctx_fr = config.CHUNK_OVERLAP_MS // config.FRAME_MS

        self.flat_words, self.counts, self.tokens, self.wlens = prepare_transcript(
            speech_text, sentence_offsets
        )
        # Per-sentence TOKEN range [tstart, tend); None for a no-word sentence. A
        # sentence finalizes when token (tend-1) commits (commits are in order).
        self._sent_tok_range: list[tuple[int, int] | None] = []
        wi = tok = 0
        word_tok_start: list[int] = []
        for n in self.wlens:
            word_tok_start.append(tok)
            tok += n
        total_tokens = tok
        for cnt in self.counts:
            if cnt == 0:
                self._sent_tok_range.append(None)
                continue
            tstart = word_tok_start[wi]
            wi += cnt
            tend = word_tok_start[wi] if wi < len(word_tok_start) else total_tokens
            self._sent_tok_range.append((tstart, tend))

        self._ov = OnlineViterbi(self.tokens, max_window_frames=max_window_frames)
        self._pcm = bytearray()
        self._emitted = 0  # core emission frames already pushed into the DP
        self._E_rows: list[np.ndarray] = []  # accumulated emission (for the final object)
        self._next_sentence = 0
        self.live_events: list[dict] = []

    # -- public API --------------------------------------------------------
    def push_pcm(self, pcm_bytes: bytes) -> list[dict]:
        """Append raw s16le PCM at `src_rate`; emit newly-finalized sentence events."""
        if pcm_bytes:
            self._pcm.extend(pcm_bytes)
        # Only pay a resample + forward pass once at least one chunk of new core frames
        # is available (right-context-complete). Estimated cheaply from the byte count.
        avail_est = self._available_frames_estimate()
        if avail_est - self.ctx_fr - self._emitted < self.chunk_frames:
            return []
        return self._emit_and_commit(final=False)

    def finish(self) -> dict:
        """Flush the tail, commit all remaining sentences, return the canonical object."""
        self._emit_and_commit(final=True)
        self._ov.finish()  # commit the tail tokens that never got `lag` of lookahead
        self._finalize_ready(self._consumed_audio_sec())

        if not self._E_rows:
            raise ValueError("no audio decoded")
        from .align import align_from_emission

        import torch

        emission = torch.from_numpy(np.stack(self._E_rows)).unsqueeze(0)
        n_samples = len(self._E_rows) * config.FRAME_SAMPLES  # ratio == FRAME_SAMPLES
        result = align_from_emission(
            emission, self.flat_words, self.counts, self.tokens, self.wlens, n_samples
        )
        result["_live_events"] = self.live_events
        return result

    @property
    def consumed_audio_sec(self) -> float:
        return self._consumed_audio_sec()

    # -- internals ---------------------------------------------------------
    def _consumed_audio_sec(self) -> float:
        return (len(self._pcm) // 2) / self.src_rate

    def _available_frames_estimate(self) -> int:
        n16 = (len(self._pcm) // 2) * config.SAMPLE_RATE // self.src_rate
        return n16 // config.FRAME_SAMPLES

    def _avail_frames(self) -> tuple[int, int]:
        """(available 16 kHz samples, available 16 kHz frames) from the 24 kHz byte count
        — without resampling anything (the resample happens per emit segment)."""
        total_src = len(self._pcm) // 2
        avail16 = total_src * config.SAMPLE_RATE // self.src_rate
        return avail16, avail16 // config.FRAME_SAMPLES

    def _resample_segment(self, lo24: int, hi24: int) -> np.ndarray:
        """Resample ONLY the 24 kHz sample range [lo24:hi24] to 16 kHz.

        Resampling the whole growing buffer on every emit was O(N²) and dominated wall
        time (>1× realtime → it would lose the race with the playhead). Each emit instead
        resamples just the slice its forward pass needs (+ a sinc margin), so total
        resample work is O(N). Per-segment resampling is consistent with the proven
        chunked emission (poc23 already runs the model on independent windows); the CORE
        frames are interior to the margin, so they match a full-clip resample.
        """
        from . import audio as audiolib

        import torch

        seg = audiolib.pcm16_to_float32(bytes(self._pcm[lo24 * 2 : hi24 * 2]))
        if self.src_rate == config.SAMPLE_RATE:
            return seg
        wav = torch.from_numpy(seg.copy()).unsqueeze(0)
        return audiolib.resample_to_16k(wav, self.src_rate)[0].numpy()

    def _emit_and_commit(self, final: bool) -> list[dict]:
        import math

        fr = config.FRAME_SAMPLES
        sr = config.SAMPLE_RATE
        total_src = len(self._pcm) // 2
        avail16, n_frames = self._avail_frames()
        # Mid-stream, only emit frames whose right context (ctx_fr) has arrived; at
        # `final` emit everything that's left (the tail gets clamped right context).
        target = n_frames if final else n_frames - self.ctx_fr
        # 24 kHz indices stay on the resample lattice (multiple of src_rate/gcd) so the
        # 16 kHz mapping is exact; margin covers the resampler's edge transient.
        step = self.src_rate // math.gcd(self.src_rate, sr)
        margin = step * 200
        events: list[dict] = []
        while self._emitted < target:
            gs = self._emitted
            ge = min(target, gs + self.chunk_frames)
            lo16 = max(0, gs - self.ctx_fr) * fr
            hi16 = min(avail16, (ge + self.ctx_fr) * fr)

            lo24 = max(0, lo16 * self.src_rate // sr - margin)
            lo24 -= lo24 % step
            hi24 = min(total_src, hi16 * self.src_rate // sr + margin)
            seg16 = self._resample_segment(lo24, hi24)

            origin16 = lo24 * sr // self.src_rate  # global 16 kHz index of seg16[0]
            a = lo16 - origin16
            seg_for_model = seg16[a : a + (hi16 - lo16)]
            E = self._emit_segment(seg_for_model)

            left = gs - lo16 // fr  # left-context frames present (== ctx_fr, or gs at t=0)
            core = E[left : left + (ge - gs)]
            for row in core:
                self._E_rows.append(row)
                self._ov.push_frame(row)
                self._emitted += 1
            self._finalize_ready(self._consumed_audio_sec(), events)
            # wav2vec2 yields ~N/320 - 1 frames, so the final tail segment can produce
            # FEWER core frames than requested. If we didn't advance to `ge`, no longer /
            # bigger segment will help (we're out of audio) — stop, or the while loop would
            # spin forever re-emitting a sub-receptive-field tail (the 0.1s stall bug). The
            # at-most-one unaligned final frame (~20 ms) is immaterial.
            if self._emitted < ge:
                break
        return events

    def _emit_segment(self, seg: np.ndarray) -> np.ndarray:
        import torch

        from .model import load_model

        model, _, _ = load_model()
        with torch.inference_mode():
            em, _ = model(torch.from_numpy(np.ascontiguousarray(seg)).unsqueeze(0))
            return torch.log_softmax(em, -1)[0].numpy()

    def _finalize_ready(self, audio_sec: float, events: list[dict] | None = None) -> None:
        """Emit events for every sentence whose tokens are now fully committed."""
        bounds = self._ov.committed_bounds()
        while self._next_sentence < len(self._sent_tok_range):
            rng = self._sent_tok_range[self._next_sentence]
            if rng is None:
                ev = {"i": self._next_sentence, "start": None, "end": None, "finalized_audio_sec": round(audio_sec, 3)}
            else:
                tstart, tend = rng
                if (tend - 1) not in bounds:
                    break  # last token not committed yet → this sentence isn't ready
                start = config.frame_to_sec(bounds[tstart][0], config.FRAME_SAMPLES)
                end = config.frame_to_sec(bounds[tend - 1][1], config.FRAME_SAMPLES)
                ev = {
                    "i": self._next_sentence,
                    "start": round(start, 3),
                    "end": round(end, 3),
                    "finalized_audio_sec": round(audio_sec, 3),
                }
            self.live_events.append(ev)
            if events is not None:
                events.append(ev)
            self._next_sentence += 1
