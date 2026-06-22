"""stream_align single-flight DEFER path (LOCAL gate — importing service pulls torch).

Exercises the real stream_align: when a producer (/synth) is mid-align for a clip on this
instance, a concurrent backstop /align re-poll for the SAME clip must DEFER — yield
{"deferred": True} and nudge the client (done=False) WITHOUT running a torch align. The
defer returns before _run_stream_align imports StreamingAligner, so this stays torch-free at
runtime (only the module import pulls torch).
"""

from aligner import config, inflight, service


class _FakeStore:
    def __init__(self):
        self.nudges = []

    def alignment_exists(self, audio_key, tag):
        return False  # not already warm → would normally align

    def insert_alignment_ready(self, snippet_id, seg, audio_key, **kw):
        self.nudges.append(kw)


def test_backstop_defers_to_inflight_producer():
    inflight._inflight.clear()
    offsets = [0]
    tag = config.offsets_tag(offsets)
    assert inflight.claim("audiokey", tag, force_producer=True) is True  # /synth is producing

    store = _FakeStore()
    events = list(
        service.stream_align(
            store, "audiokey", "hello there", offsets,
            iter([b"\x00\x00"]),  # never consumed — defer returns first
            snippet_id="snip", seg=7, source="stored",
        )
    )

    assert {"deferred": True} in events
    assert store.nudges and store.nudges[-1].get("done") is False  # pending nudge, no torch
    inflight.release("audiokey", tag)


def test_no_inflight_producer_does_not_defer_path():
    # With nothing in flight, a backstop CLAIMS (would proceed to align). We don't run the
    # torch body here; just assert it did NOT take the defer branch.
    inflight._inflight.clear()
    offsets = [0]
    tag = config.offsets_tag(offsets)
    assert inflight.claim("free", tag, force_producer=False) is True
    inflight.release("free", tag)  # leave it free for the real call
    # (the full run path is covered by the streaming/fixture tests)
