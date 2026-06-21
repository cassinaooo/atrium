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
from starlette.requests import ClientDisconnect
from starlette.responses import Response, StreamingResponse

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
async def align_stream(request: Request) -> Response:
    """Buffered streaming aligner (Phase 2): finalize per-sentence timestamps from the
    teed PCM of a cold paragraph so its real offsets land during the first play (spec §4a).

    Transport is a BUFFERED POST — `[uint32 BE meta-len][meta json][all s16le PCM]` in ONE
    body — because undici can't reliably stream a duplex request body from Vercel. So we
    read the FULL body UP FRONT, while the client is still awaiting the response (its
    `fetch` hasn't resolved because we haven't sent headers yet). That ordering is the
    whole fix: the previous version read the body LAZILY inside the response generator, so
    headers went out first → the app's fetch resolved → the serverless function froze →
    `request.stream()` then raised `ClientDisconnect` before a single byte was read and the
    worker never ran (silently caught by the batch backstop). Reading first means a
    post-response client freeze can't truncate the PCM.

    The blocking work (torch emission + DP + Storage writes) runs in ONE daemon worker
    thread that processes the whole buffered paragraph to completion server-side —
    independent of whether the client drains the response. Results stream back as NDJSON
    (one object per finalized batch, then a final `done`) AND land as alignment_ready rows
    the client subscribes to; per-paragraph scope (`seg`) bounds the work, and any failure
    leaves the client on the estimate + batch backstop.
    """
    try:
        body = await request.body()
    except ClientDisconnect:
        # Client vanished before the body was delivered — the batch backstop still aligns.
        log("align.stream_client_gone")
        return Response(status_code=204)

    # Parse the length-prefixed JSON metadata header, then everything after it is PCM.
    if len(body) < 4:
        log("align.stream_no_meta", bytes=len(body))
        return Response(status_code=204)
    (mlen,) = _META_HEADER.unpack_from(body, 0)
    if mlen > _MAX_META_BYTES or len(body) < 4 + mlen:
        log("align.stream_bad_header", mlen=mlen, buf_len=len(body), head=bytes(body[:16]).hex())
        return Response(status_code=204)
    try:
        meta = json.loads(bytes(body[4 : 4 + mlen]))
    except (ValueError, UnicodeDecodeError) as e:
        log("align.stream_bad_meta", error=str(e)[:200], head=bytes(body[:16]).hex())
        return Response(status_code=204)
    pcm = bytes(body[4 + mlen :])
    src_rate = int(meta.get("src_rate", 24000) or 24000)
    log("align.stream_recv", seg=meta.get("seg"), src_rate=src_rate, pcm_bytes=len(pcm))

    out_q: queue.Queue = queue.Queue()  # (kind, value) results back to the client

    def _pcm_iter():
        # Feed the buffered PCM to the online aligner in ~0.5 s slices so its progressive
        # emission cadence (per-sentence rows ahead of the playhead) is preserved.
        step = max(2, src_rate)  # src_rate bytes of s16le mono ≈ 0.5 s
        for i in range(0, len(pcm), step):
            yield pcm[i : i + step]

    def _worker() -> None:
        try:
            for ev in stream_align(
                _store(),
                meta["audio_key"],
                meta["speech_text"],
                meta["sentence_offsets"],
                _pcm_iter(),
                src_rate=src_rate,
                snippet_id=meta.get("snippet_id"),
                seg=meta.get("seg"),
                force=bool(meta.get("force", False)),
            ):
                out_q.put(("event", ev))
            # Best-effort: cache the 16 kHz aligner-input PCM (derived from the teed buffer,
            # no m4a decode) so a later batch re-align (re-chunk) skips ffmpeg AND is immune
            # to a poison/truncated m4a — the tee already is, this extends that to the batch
            # path. After streaming, off the client's critical path; never fails the stream.
            try:
                import aligner.audio as _audio

                _store().put_pcm16(meta["audio_key"], _audio.resample_pcm16(pcm, src_rate))
            except Exception as e:  # noqa: BLE001 — the artifact is an upgrade, not required
                log("align.pcm_store_failed", error=str(e)[:200], seg=meta.get("seg"))
        except ValueError as e:  # caps / transcript-audio mismatch — expected
            log("align.stream_rejected", reason=str(e))
            out_q.put(("error", str(e)))
        except Exception as e:  # noqa: BLE001
            capture(e, phase="stream")
            log("align.stream_failed", error=str(e)[:300])
            out_q.put(("error", str(e)))
        finally:
            out_q.put(None)

    # Daemon thread: runs to completion (writes rows + canonical object) even if the
    # client stops reading the NDJSON below.
    threading.Thread(target=_worker, daemon=True).start()

    async def _body():
        loop = asyncio.get_event_loop()
        while True:
            item = await loop.run_in_executor(None, out_q.get)
            if item is None:
                break
            kind, val = item
            yield (json.dumps({kind: val}) + "\n").encode()

    return StreamingResponse(_body(), media_type="application/x-ndjson")
