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
    """LIVE streaming aligner (Phase 2): finalize per-sentence timestamps from the teed PCM
    of a cold paragraph AS IT SYNTHESIZES, so each sentence's real offsets land a beat after
    its audio — not at synth-end (spec §4a).

    Body framing: `[uint32 BE meta-len][meta json][s16le PCM frames…]`. The app now STREAMS
    the body via Node `https.request` (a writable request body that genuinely streams —
    unlike undici's broken duplex `fetch`, the #118 cause that forced the old buffered POST).
    We read it INCREMENTALLY here — `async for chunk in request.stream()` in THIS coroutine
    (the only place uvicorn reliably pumps receive: not a detached create_task [#118 trap 1],
    not the response generator [needs full-duplex-while-sending, which h11 won't pump]) —
    parse the header, start the worker, and feed PCM to it as it arrives. The worker ingests
    live and writes per-sentence `alignment_ready` rows to the DB live; the CLIENT reads
    those rows live via the marker-stream endpoint, so this NDJSON response (drained by the
    app only for logging + to gate `await end()`) is returned AFTER the body is read — no
    duplex needed. If the platform happens to buffer the outbound body, this degrades to a
    burst at synth-end (the old behaviour) with no regression.

    The blocking work (torch emission + DP + Storage writes) runs in ONE daemon worker thread
    that finishes server-side regardless of whether the app drains the response; per-paragraph
    scope (`seg`) bounds it, and any failure leaves the client on the estimate + batch backstop.
    """
    # INCREMENTAL read (live tee): consume `request.stream()` chunk-by-chunk so the worker
    # ingests PCM AS IT ARRIVES — the aligner emits per-sentence rows DURING synth, not at
    # synth-end. The client now streams the body via Node `https.request` (a writable body),
    # which — unlike undici's broken duplex `fetch` (#118) — actually streams; verified by a
    # spike. If the platform happens to buffer the outbound body, this degrades gracefully
    # (the whole body arrives in a burst → same as the old buffered path, no regression).
    in_q: "queue.Queue" = queue.Queue()  # PCM byte-chunks → worker; None = end-of-stream
    out_q: "queue.Queue" = queue.Queue()  # (kind, value) results → client NDJSON; None = done
    st: dict = {"meta": None, "src_rate": 24000, "pcm": bytearray(), "started": False}

    def _pcm_iter():
        # Re-slice into ~0.5 s units so the online aligner's progressive emission cadence is
        # preserved regardless of how the transport chunked the bytes. Blocks on `in_q`.
        step = max(2, st["src_rate"])  # src_rate bytes of s16le mono ≈ 0.5 s
        carry = bytearray()
        while True:
            item = in_q.get()
            if item is None:
                break
            carry.extend(item)
            while len(carry) >= step:
                yield bytes(carry[:step])
                del carry[:step]
        if carry:
            yield bytes(carry)

    def _worker() -> None:
        meta = st["meta"]
        try:
            for ev in stream_align(
                _store(),
                meta["audio_key"],
                meta["speech_text"],
                meta["sentence_offsets"],
                _pcm_iter(),
                src_rate=st["src_rate"],
                snippet_id=meta.get("snippet_id"),
                seg=meta.get("seg"),
                force=bool(meta.get("force", False)),
            ):
                out_q.put(("event", ev))
            # The full PCM is complete now (EOS received) → cache the 16 kHz aligner-input
            # artifact so a later batch re-align skips ffmpeg AND is immune to a poison m4a.
            try:
                import aligner.audio as _audio

                _store().put_pcm16(meta["audio_key"], _audio.resample_pcm16(bytes(st["pcm"]), st["src_rate"]))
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

    # Read the body INCREMENTALLY in the MAIN coroutine (the documented-pumped pattern — NOT
    # a detached create_task [#118 trap 1], NOT inside the response generator [needs
    # full-duplex while sending, which uvicorn/h11 doesn't pump]). As each body chunk
    # arrives we parse the header, start the worker, and feed PCM to `in_q` — so the worker
    # ingests PCM LIVE during synth and writes per-sentence `alignment_ready` rows to the DB
    # live. The CLIENT gets those rows live via the MARKER STREAM (DB), so this NDJSON
    # response (logging only) is returned AFTER the body is read — no duplex needed.
    header = bytearray()
    mlen: int | None = None
    try:
        async for chunk in request.stream():
            if not st["started"]:
                header.extend(chunk)
                if mlen is None and len(header) >= 4:
                    (mlen,) = _META_HEADER.unpack_from(header, 0)
                    if mlen > _MAX_META_BYTES:
                        log("align.stream_bad_header", mlen=mlen)
                        return Response(status_code=204)
                if mlen is not None and len(header) >= 4 + mlen:
                    try:
                        st["meta"] = json.loads(bytes(header[4 : 4 + mlen]))
                    except (ValueError, UnicodeDecodeError) as e:
                        log("align.stream_bad_meta", error=str(e)[:200])
                        return Response(status_code=204)
                    st["src_rate"] = int(st["meta"].get("src_rate", 24000) or 24000)
                    st["started"] = True
                    log("align.stream_recv", seg=st["meta"].get("seg"), src_rate=st["src_rate"], streamed=True)
                    threading.Thread(target=_worker, daemon=True).start()
                    rest = bytes(header[4 + mlen :])
                    if rest:
                        st["pcm"].extend(rest)
                        in_q.put(rest)
            else:
                st["pcm"].extend(chunk)
                in_q.put(bytes(chunk))
    except ClientDisconnect:
        # Client froze/closed mid-body; the worker finalizes whatever it received. (We await
        # end()/req 'finish' on the client before the serverless freeze, so the body is
        # normally complete by here.)
        log("align.stream_client_gone", seg=(st["meta"] or {}).get("seg"))

    if not st["started"]:
        log("align.stream_no_meta", bytes=len(header))
        return Response(status_code=204)
    in_q.put(None)  # EOS → the worker drains _pcm_iter and finalizes

    # The worker has been running live; drain its remaining output as the NDJSON response
    # (logging + the route's `await end()`). The alignment_ready rows are already in the DB.
    async def _body():
        loop = asyncio.get_event_loop()
        while True:
            item = await loop.run_in_executor(None, out_q.get)
            if item is None:
                break
            kind, val = item
            yield (json.dumps({kind: val}) + "\n").encode()

    return StreamingResponse(_body(), media_type="application/x-ndjson")
