"""Single-flight registry for the alignment compute (torch-free)."""

from aligner import inflight


def setup_function():
    inflight._inflight.clear()


def test_first_claims_second_defers_same_clip():
    assert inflight.claim("k", "t", force_producer=False) is True
    assert inflight.claim("k", "t", force_producer=False) is False  # duplicate backstop defers
    inflight.release("k", "t")
    assert inflight.claim("k", "t", force_producer=False) is True  # freed → claims again
    inflight.release("k", "t")


def test_producer_always_runs_even_if_inflight():
    assert inflight.claim("k", "t", force_producer=False) is True
    # The live /synth producer owns the cold clip's PCM — it must run regardless of an
    # in-flight backstop, else a cold clip (no cached m4a for the backstop to align) gets no
    # alignment at all.
    assert inflight.claim("k", "t", force_producer=True) is True
    inflight.release("k", "t")


def test_distinct_clips_do_not_collide():
    assert inflight.claim("k", "t1", force_producer=False) is True
    assert inflight.claim("k", "t2", force_producer=False) is True  # different tag (re-chunk)
    assert inflight.claim("k2", "t1", force_producer=False) is True  # different key
    for a, b in [("k", "t1"), ("k", "t2"), ("k2", "t1")]:
        inflight.release(a, b)


def test_release_is_idempotent():
    inflight.release("nope", "nope")  # no error on a key that was never claimed
    assert inflight.claim("k", "t", force_producer=False) is True
    inflight.release("k", "t")
    inflight.release("k", "t")  # double release is harmless
    assert inflight.claim("k", "t", force_producer=False) is True
    inflight.release("k", "t")
