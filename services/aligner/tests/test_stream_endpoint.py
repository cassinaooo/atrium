"""Guards the /align/stream BUFFERED-body contract against a REAL uvicorn.

Two regressions this pins, both of which made the worker silently never run (the batch
backstop masked them, so it "worked in general"):
  1. reading `request.stream()` in a DETACHED `create_task` uvicorn never pumps → empty 200;
  2. reading the body LAZILY inside the StreamingResponse generator → headers go out first,
     the app's buffered `fetch` resolves, the serverless function freezes, and the body read
     then raises `ClientDisconnect` before a single byte — worker never starts.
The endpoint now reads the FULL body UP FRONT (`await request.body()`) before responding.
This posts a single buffered framed body (`[len][meta][PCM]`, exactly what the app sends)
to a real uvicorn subprocess with storage stubbed to an unreachable host: the worker must
still START (parse the header, drain the PCM) and only then fail at storage — proving the
body reached `stream_align`, NOT an empty/`ClientDisconnect` 200. Needs torch (the app
imports it) + a free port; skips otherwise.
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


def test_align_stream_reads_body_then_runs_worker():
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
    try:
        base = f"http://127.0.0.1:{port}"
        for _ in range(120):  # wait for startup (torch import)
            try:
                if httpx.get(base + "/docs", timeout=1).status_code:
                    break
            except Exception:
                time.sleep(0.5)
        else:
            pytest.skip("uvicorn did not come up")

        meta = {"audio_key": "endpointtest", "speech_text": "hello world", "sentence_offsets": [0], "src_rate": 24000}
        pcm = b"\x01\x02" * 30_000

        # ONE buffered body — exactly what the app sends (undici can't stream the body).
        r = httpx.post(base + "/align/stream", content=_framed(meta, pcm), timeout=30)
        assert r.status_code == 200
        # NOT an empty 200: the worker ran and emitted at least one event (here an error,
        # because storage is unreachable — but it got PAST header parse + PCM drain).
        events = [json.loads(line) for line in r.text.splitlines() if line.strip()]
        assert events, f"empty response body — the body-read regression is back: {r.text!r}"
        # The failure is a downstream/storage error, NOT a metadata/parse failure.
        errs = [e.get("error", "") for e in events if "error" in e]
        assert errs, f"expected the stubbed-storage error event, got {events}"
        assert "meta" not in errs[0].lower() and "header" not in errs[0].lower()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
