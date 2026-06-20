"""HTTP surface for the aligner (Cloud Run).

Invocation is authenticated by Cloud Run IAM: Vercel calls with a Google ID token
and the service is deployed with `--no-allow-unauthenticated`, so Cloud Run's
front end rejects un-IAM'd callers BEFORE the request reaches this app. We don't
re-verify the token here (Cloud Run already did); we just do the work.
"""

import asyncio
import json
import os
import queue
import struct
import threading

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.responses import StreamingResponse

from . import config
from .model import warm
from .service import align_key, backfill, stream_align
from .storage import AlignStorage
from .telemetry import capture, init_telemetry, log

app = FastAPI(title="reader-app aligner", version=str(config.ALIGNER_VERSION))

# One storage client + warm model per process.
_storage: AlignStorage | None = None


def _store() -> AlignStorage:
    global _storage
    if _storage is None:
        _storage = AlignStorage()
    return _storage


@app.on_event("startup")
def _startup() -> None:
    # Sentry (errors + structured logs) when SENTRY_DSN is set; no-op otherwise.
    on = init_telemetry()
    log("aligner.startup", aligner_version=config.ALIGNER_VERSION, sentry=on)
    # Pre-load weights unless explicitly skipped (tests set ALIGNER_SKIP_WARM=1).
    if os.environ.get("ALIGNER_SKIP_WARM") != "1":
        warm()


class AlignRequest(BaseModel):
    audio_key: str = Field(..., description="sha256 audio content hash (no extension)")
    speech_text: str
    sentence_offsets: list[int]
    snippet_id: str | None = None
    seg: int | None = None
    force: bool = False


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True, "aligner_version": config.ALIGNER_VERSION}


@app.post("/align")
def align(req: AlignRequest) -> dict:
    try:
        return align_key(
            _store(),
            req.audio_key,
            req.speech_text,
            req.sentence_offsets,
            force=req.force,
            snippet_id=req.snippet_id,
            seg=req.seg,
        )
    except ValueError as e:
        # Transcript/audio mismatch, caps, empty text — client falls back to estimate.
        # Expected, not an error: log for visibility, don't capture to Sentry.
        log("align.rejected", audio_key=req.audio_key, seg=req.seg, reason=str(e))
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:  # noqa: BLE001
        capture(e, audio_key=req.audio_key, snippet_id=req.snippet_id, seg=req.seg)
        log("align.failed", audio_key=req.audio_key, seg=req.seg, error=str(e)[:300])
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/align/batch")
def align_batch(force: bool = False) -> dict:
    backfill(_store(), force=force)
    return {"ok": True}


# Wire format for /align/stream's request body: a length-prefixed JSON metadata header
# (audio_key, speech_text, sentence_offsets, src_rate, snippet_id, seg) followed by raw
# little-endian s16 PCM frames; the stream's END is the EOS. JSON-in-header (not query
# params/headers) so a long paragraph's spoken text can't blow a URL/header size cap.
_META_HEADER = struct.Struct(">I")
# Refuse a metadata header larger than this (a malformed/oversized client can't make us
# buffer arbitrarily before we even know what it wants).
_MAX_META_BYTES = 1 << 20


@app.post("/align/stream")
async def align_stream(request: Request) -> StreamingResponse:
    """Live streaming aligner (Phase 2): consume teed PCM as Gemini synthesizes it and
    finalize per-sentence timestamps ~300 ms behind the audio frontier (spec §4a).

    The blocking work (torch emission + DP + Storage writes) runs in ONE worker thread
    fed by a queue; the request body is consumed INSIDE the response generator (the
    coroutine uvicorn actually drives) — NOT a detached task, which ASGI never pumps, so
    the body was never read and the response came back empty (the bug this replaces).
    Results stream back as NDJSON (one object per finalized batch, then a final `done`)
    and ALSO land as alignment_ready rows the client subscribes to. Per-paragraph scope
    (`seg`) bounds the work; any failure ends the stream and leaves the client on the
    estimate + batch backstop.
    """
    in_q: queue.Queue = queue.Queue()  # PCM byte chunks (unbounded: one paragraph fits)
    out_q: queue.Queue = queue.Queue()  # (kind, value) results back to the client
    loop = asyncio.get_event_loop()

    def _pcm_iter():
        while True:
            item = in_q.get()
            if item is None:
                return
            yield item

    def _worker(meta: dict) -> None:
        try:
            for ev in stream_align(
                _store(),
                meta["audio_key"],
                meta["speech_text"],
                meta["sentence_offsets"],
                _pcm_iter(),
                src_rate=int(meta.get("src_rate", 24000)),
                snippet_id=meta.get("snippet_id"),
                seg=meta.get("seg"),
                force=bool(meta.get("force", False)),
            ):
                out_q.put(("event", ev))
        except ValueError as e:  # caps / transcript-audio mismatch — expected
            log("align.stream_rejected", reason=str(e))
            out_q.put(("error", str(e)))
        except Exception as e:  # noqa: BLE001
            capture(e, phase="stream")
            log("align.stream_failed", error=str(e)[:300])
            out_q.put(("error", str(e)))
        finally:
            out_q.put(None)

    async def _body():
        # Read the metadata header from the request stream, start the worker, then pump
        # PCM into it — all within this generator so uvicorn drives the ASGI receive.
        buf = bytearray()
        meta: dict | None = None
        worker: threading.Thread | None = None
        nbytes = 0
        first_chunk = True
        try:
            async for chunk in request.stream():
                if meta is None:
                    if first_chunk:
                        first_chunk = False
                        log("align.stream_first_chunk", chunk_len=len(chunk), head=chunk[:16].hex())
                    buf.extend(chunk)
                    if len(buf) >= 4:
                        (mlen,) = _META_HEADER.unpack_from(buf, 0)
                        if mlen > _MAX_META_BYTES:
                            log("align.stream_bad_header", mlen=mlen, buf_len=len(buf), head=bytes(buf[:16]).hex())
                            return
                        if len(buf) >= 4 + mlen:
                            meta = json.loads(bytes(buf[4 : 4 + mlen]))
                            log("align.stream_recv", seg=meta.get("seg"), src_rate=meta.get("src_rate"))
                            worker = threading.Thread(target=_worker, args=(meta,), daemon=True)
                            worker.start()
                            tail = bytes(buf[4 + mlen :])
                            if tail:
                                nbytes += len(tail)
                                in_q.put(tail)
                    continue
                nbytes += len(chunk)
                in_q.put(chunk)
                # Forward any events finalized so far without blocking the read.
                while not out_q.empty():
                    item = out_q.get_nowait()
                    if item is not None:
                        kind, val = item
                        yield (json.dumps({kind: val}) + "\n").encode()
        finally:
            in_q.put(None)  # EOS — unblocks the worker even on a client disconnect

        if meta is None:
            log("align.stream_no_meta", bytes=len(buf))
            return
        # Body fully read; drain the rest of the worker's events as they finalize.
        while True:
            item = await loop.run_in_executor(None, out_q.get)
            if item is None:
                break
            kind, val = item
            yield (json.dumps({kind: val}) + "\n").encode()

    return StreamingResponse(_body(), media_type="application/x-ndjson")
