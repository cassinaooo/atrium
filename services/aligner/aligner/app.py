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

from . import config, encode, tts
from .model import warm
from .service import align_key, backfill, stream_align
from .storage import AlignStorage, AudioNotFound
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
    except AudioNotFound as e:
        # The clip's audio isn't cached YET. Expected, not an error: the read-through
        # /align fires on a client miss, and the reader warms alignment ahead of playback,
        # so a not-yet-played paragraph legitimately has no audio to align. 409 (not 422 —
        # this is "not ready", not "rejected"); the client stays on the estimate and
        # re-polls once synthesis lands. Deliberately NOT captured to Sentry.
        log("align.audio_missing", audio_key=req.audio_key, snippet_id=req.snippet_id, seg=req.seg)
        raise HTTPException(status_code=409, detail=str(e))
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


class SynthRequest(BaseModel):
    audio_key: str = Field(..., description="sha256 audio content hash (no extension)")
    speech_text: str
    sentence_offsets: list[int]
    voice: str | None = None
    model: str | None = None
    snippet_id: str | None = None
    seg: int | None = None
    force: bool = False


@app.post("/synth")
async def synth(req: SynthRequest):
    """Co-located cold path: synthesize the clip AND align it in one process, streaming
    fMP4/AAC back to the Vercel relay as it's produced.

    FastAPI reads + validates the small JSON body in the request coroutine (via the model
    param), so there is no uvicorn `receive` trap here — that hazard is specific to LAZILY
    reading a streamed body, which this endpoint doesn't do (the audio body is the
    RESPONSE, not the request).

    The Gemini PCM is TEED:
      1. the byte-identical encoder (encode.stream_fmp4 — the SAME vo-aacenc WASM the app
         ships) turns it into the fMP4 fragments that ARE this response; the relay streams
         them to the client incrementally and writes the audio cache itself on completion
         (the relay owns the cache write — see PR3), and
      2. a worker thread drives the SAME StreamingAligner the tee path uses (stream_align),
         emitting alignment_ready rows + the canonical alignment object.
    Audio and alignment are DECOUPLED: a slow/failed alignment never stalls playback, and a
    client disconnect can't stop the server-side alignment finishing.

    Failure policy (HARD #5 — never a silent-audio regression):
      - BEFORE the first fragment (auth/synth/encode failed, or zero audio) → 502, so the
        relay falls back to its local synth.
      - AFTER bytes are flowing, a mid-stream failure ABORTS the response uncleanly so the
        relay sees an incomplete body and does NOT cache a truncated clip (mirrors the
        app's own streaming synth, which skips its cache write on a mid-flight error).
    """
    voice = req.voice or tts.DEFAULT_VOICE
    model = req.model or tts.DEFAULT_MODEL

    aligner_q: queue.Queue = queue.Queue()  # PCM chunks tee'd to the aligner worker
    frag_q: queue.Queue = queue.Queue()  # fMP4 fragments back to the relay
    pipeline_err: dict = {}

    def _teed_pcm():
        # Runs in encode.stream_fmp4's internal stdin-writer thread: pull Gemini PCM, tee a
        # copy to the aligner, hand the original to the encoder. The sentinel ends the
        # aligner's consumption even if synth raises.
        try:
            for chunk in tts.stream_pcm(req.speech_text, voice, model=model):
                aligner_q.put(chunk)
                yield chunk
        finally:
            aligner_q.put(None)

    def _aligner_chunks():
        while True:
            c = aligner_q.get()
            if c is None:
                return
            yield c

    def _align_worker():
        try:
            for _ in stream_align(
                _store(),
                req.audio_key,
                req.speech_text,
                req.sentence_offsets,
                _aligner_chunks(),
                src_rate=tts.TTS_SAMPLE_RATE,
                snippet_id=req.snippet_id,
                seg=req.seg,
                force=req.force,
                source="synth",
            ):
                pass
        except ValueError as e:  # caps / transcript-audio mismatch — expected; estimate floor
            log("synth.align_rejected", audio_key=req.audio_key, seg=req.seg, reason=str(e)[:200])
        except Exception as e:  # noqa: BLE001 — alignment is an upgrade, never fatal to audio
            capture(e, phase="synth_align")
            log("synth.align_failed", audio_key=req.audio_key, seg=req.seg, error=str(e)[:300])

    def _audio_worker():
        try:
            for frag in encode.stream_fmp4(_teed_pcm()):
                frag_q.put(frag)
        except Exception as e:  # noqa: BLE001
            pipeline_err["audio"] = e
            capture(e, phase="synth_audio")
            log("synth.audio_failed", audio_key=req.audio_key, seg=req.seg, error=str(e)[:300])
            aligner_q.put(None)  # unblock the aligner worker if synth died mid-stream
        finally:
            frag_q.put(None)

    threading.Thread(target=_align_worker, daemon=True).start()
    threading.Thread(target=_audio_worker, daemon=True).start()

    # Prime: wait for the first fragment so a synth/auth/encode failure (no audio) becomes a
    # 502 the relay falls back on, instead of a 200 with zero/partial audio.
    loop = asyncio.get_event_loop()
    first = await loop.run_in_executor(None, frag_q.get)
    if first is None:
        err = pipeline_err.get("audio")
        log("synth.no_audio", audio_key=req.audio_key, seg=req.seg, error=(str(err)[:300] if err else None))
        raise HTTPException(status_code=502, detail="aligner synth produced no audio")

    log("synth.stream_start", audio_key=req.audio_key, seg=req.seg, voice=voice, model=model)

    async def _body():
        yield first
        while True:
            item = await loop.run_in_executor(None, frag_q.get)
            if item is None:
                break
            yield item
        if pipeline_err.get("audio") is not None:
            # Mid-stream synth/encode failure: abort so the chunked body ends UNCLEANLY and
            # the relay won't cache a truncated clip.
            raise RuntimeError("aligner synth failed mid-stream")

    return StreamingResponse(_body(), media_type="audio/mp4")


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
