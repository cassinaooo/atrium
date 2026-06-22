"""In-process single-flight registry for the alignment COMPUTE (torch-free).

The cold-path /synth (source="synth") is the authoritative live producer for a clip and
ALWAYS runs; a concurrent BACKSTOP align of the SAME clip (a /align read-through re-poll)
that lands on this instance while one is already in flight DEFERS to it — see service.py
stream_align. Per-INSTANCE only (Cloud Run runs several): it collapses the within-instance
duplicate torch passes that concurrency packs onto one box, not cross-instance ones — a
best-effort contention cut so a duplicate align can't steal CPU from the producer's live
finalization (the n_finalized_live=0-under-load symptom).

Torch-free + dependency-free so it's unit-testable in the torch-free CI job.
"""

import threading

_lock = threading.Lock()
_inflight: set[tuple[str, str]] = set()


def claim(audio_key: str, tag: str, *, force_producer: bool) -> bool:
    """Mark (audio_key, tag) in flight. Returns True if the caller should RUN, False if it
    should DEFER (another align for this exact clip is already in flight here). A
    `force_producer` caller (the live /synth) always runs and (re)marks the key."""
    k = (audio_key, tag)
    with _lock:
        if not force_producer and k in _inflight:
            return False
        _inflight.add(k)
        return True


def release(audio_key: str, tag: str) -> None:
    with _lock:
        _inflight.discard((audio_key, tag))
