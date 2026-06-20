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

    Socket I/O is async; the blocking work (torch emission + DP + Storage writes) runs
    in ONE worker thread fed by a queue — so reading the PCM is never blocked by a
    forward pass (the rung23 reader-thread/compute split). Results stream back as NDJSON
    (one object per finalized batch, then a final `done`), and ALSO land as
    alignment_ready rows the client subscribes to. Per-paragraph scope (`seg`) bounds the
    work; any failure ends the stream and leaves the client on the estimate + batch
    backstop.
    """
    raw = request.stream()
    in_q: queue.Queue = queue.Queue()  # PCM byte chunks (unbounded: one paragraph fits)
    out_q: queue.Queue = queue.Queue()  # (kind, value) results back to the client
    loop = asyncio.get_event_loop()
    meta_future: asyncio.Future = loop.create_future()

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

    async def _reader() -> None:
        """Parse the metadata header, then pump PCM into the worker queue."""
        buf = bytearray()
        meta: dict | None = None
        try:
            async for chunk in raw:
                if meta is None:
                    buf.extend(chunk)
                    if len(buf) >= 4:
                        (mlen,) = _META_HEADER.unpack_from(buf, 0)
                        if mlen > _MAX_META_BYTES:
                            raise ValueError("metadata header too large")
                        if len(buf) >= 4 + mlen:
                            meta = json.loads(bytes(buf[4 : 4 + mlen]))
                            if not meta_future.done():
                                meta_future.set_result(meta)
                            tail = bytes(buf[4 + mlen :])
                            if tail:
                                in_q.put(tail)
                    continue
                in_q.put(chunk)
        except Exception as e:  # noqa: BLE001
            if not meta_future.done():
                meta_future.set_exception(e)
        finally:
            in_q.put(None)  # EOS — unblocks the worker even on client disconnect

    read_task = loop.create_task(_reader())

    async def _body():
        try:
            meta = await meta_future
        except Exception:  # malformed header → empty stream, client keeps the estimate
            await read_task
            return
        threading.Thread(target=_worker, args=(meta,), daemon=True).start()
        try:
            while True:
                item = await loop.run_in_executor(None, out_q.get)
                if item is None:
                    break
                kind, val = item
                yield (json.dumps({kind: val}) + "\n").encode()
        finally:
            await read_task

    return StreamingResponse(_body(), media_type="application/x-ndjson")
