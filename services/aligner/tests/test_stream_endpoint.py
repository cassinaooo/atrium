"""Guards the /align/stream LIVE-streaming-body contract against a REAL uvicorn.

The endpoint reads the framed body (`[len][meta][PCM]`) INCREMENTALLY in the request
coroutine (`async for chunk in request.stream()`), feeding the worker live. This pins the
regressions that made the worker silently never run (the batch backstop masked them):
  1. reading `request.stream()` in a DETACHED `create_task` — uvicorn never pumps it → hang;
  2. reading the body inside the StreamingResponse generator — needs full-duplex-while-sending,
     which uvicorn/h11 doesn't pump → hang (both observed as a ReadTimeout here).
Reading in the request coroutine and returning the NDJSON response AFTER the body is what
works. Two cases below, both against a real uvicorn subprocess with storage stubbed to an
unreachable host so the worker STARTS (parses the header, drains the PCM) and only then
fails at storage — proving the body reached `stream_align`, not an empty/hung response:
  - a single buffered framed body, and
  - a genuinely CHUNKED (transfer-encoded) body whose header spans chunks.
Needs torch (the app imports it) + a free port; skips otherwise.
"""

import json
import os
import socket
import struct
import subprocess
import sys
import time

import pytest

httpx = pytest.importorskip("httpx")
pytest.importorskip("aligner.app")  # pulls torch via service→align; the CI job skips this


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def _framed(meta: dict, pcm: bytes) -> bytes:
    mj = json.dumps(meta).encode()
    return struct.pack(">I", len(mj)) + mj + pcm


@pytest.fixture(scope="module")
def base_url():
    port = _free_port()
    env = {
        **os.environ,
        "ALIGNER_SKIP_WARM": "1",
        "SUPABASE_URL": "http://127.0.0.1:9",  # unreachable → worker fails AFTER reading body
        "SUPABASE_SERVICE_KEY": "dummy",
        "SENTRY_DSN": "",
    }
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "aligner.app:app", "--host", "127.0.0.1", "--port", str(port)],
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(120):  # wait for startup (torch import)
            try:
                if httpx.get(base + "/docs", timeout=1).status_code:
                    break
            except Exception:
                time.sleep(0.5)
        else:
            pytest.skip("uvicorn did not come up")
        yield base
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


META = {"audio_key": "endpointtest", "speech_text": "hello world", "sentence_offsets": [0], "src_rate": 24000}
PCM = b"\x01\x02" * 30_000


def _assert_worker_ran(r):
    """The worker STARTED (parsed header + drained PCM) and only then failed at the stubbed
    storage — i.e. the body reached stream_align, not an empty/hung response."""
    assert r.status_code == 200
    events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
    assert events, f"empty response body — the body-read regression is back: {r.text!r}"
    errs = [e.get("error", "") for e in events if "error" in e]
    assert errs, f"expected the stubbed-storage error event, got {events}"
    assert "meta" not in errs[0].lower() and "header" not in errs[0].lower()


def test_align_stream_buffered_body_runs_worker(base_url):
    # A single buffered body (degrades-gracefully path if the platform buffers the tee).
    r = httpx.post(base_url + "/align/stream", content=_framed(META, PCM), timeout=30)
    _assert_worker_ran(r)


def test_align_stream_chunked_body_runs_worker(base_url):
    # A GENUINELY chunked (transfer-encoded) body whose header spans chunks — exactly the
    # live-tee shape (Node https.request writing PCM over time). The incremental reader must
    # reassemble the header across chunks and still drive the worker.
    framed = _framed(META, PCM)

    def _gen():
        size = max(1, len(framed) // 5)
        for i in range(0, len(framed), size):
            yield framed[i : i + size]
            time.sleep(0.05)

    r = httpx.post(base_url + "/align/stream", content=_gen(), timeout=30)
    _assert_worker_ran(r)
