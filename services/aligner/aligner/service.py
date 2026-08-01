"""Orchestration: fetch audio → decode → align → write sidecar. Idempotent.

Shared by the HTTP handler and the `--backfill` CLI. Logs structured JSON to
stdout (one line per event) — alignment text is loggable, but audio bytes and the
service key are NEVER logged (spec §6).
"""

import sys
import time

from . import audio as audiolib
from . import inflight
from . import config
from .align import align_waveform
from .storage import AlignStorage, AudioNotFound
from .telemetry import capture
from .telemetry import log as _log


def _sentence_preview(speech_text: str, offsets: list[int], sentences: list[dict], cap: int = 8) -> list[dict]:
    """First few sentences as {i, start, text} for log-side alignment eyeballing."""
    bounds = list(offsets) + [len(speech_text)]
    out = []
    for k, s in enumerate(sentences[:cap]):
        text = speech_text[bounds[k] : bounds[k + 1]].strip() if k < len(offsets) else ""
        out.append({"i": s["i"], "start": s["start"], "text": text})
    return out


def _clean_payload(result: dict) -> dict:
    """The on-disk schema — drop internal timing."""
    return {
        "aligner_version": result["aligner_version"],
        "audio_sec": result["audio_sec"],
        "sentences": result["sentences"],
        "words": result["words"],
        "quality": result["quality"],
    }


def align_key(
    storage: AlignStorage,
    audio_key: str,
    speech_text: str,
    sentence_offsets: list[int],
    force: bool = False,
    snippet_id: str | None = None,
    seg: int | None = None,
) -> dict:
    """Produce (or reuse) the alignment object for one audio key. Returns a summary.

    Routes by whether a CLIENT IS WAITING:
      - `snippet_id`+`seg` present (the /align read-through, fired on a client miss) →
        drive the SAME incremental StreamingAligner the /align/stream tee uses, over the
        decoded m4a, so per-sentence `alignment_ready` rows stream out PROGRESSIVELY
        (done=false … then done=true + the canonical object). The audio-certainty gate +
        breathing on the client consume those partials mid-paragraph, instead of waiting
        for the whole alignment.
      - absent (--backfill / warm-no-client) → the faster offline full-pass: there's no
        progressive consumer to serve and bulk throughput matters there (RTF ~5 vs ~2).
    Both paths write the IDENTICAL content-addressed object via the same scorer/confidence
    gate, so a key aligned by either is interchangeable — no ALIGNER_VERSION change.
    """
    if snippet_id is not None and seg is not None:
        return _align_incremental(storage, audio_key, speech_text, sentence_offsets, snippet_id, seg, force)
    return _align_offline(storage, audio_key, speech_text, sentence_offsets, force)


def _load_16k_wav(storage: AlignStorage, audio_key: str):
    """The aligner's 16 kHz input for a key: the cached PCM artifact if present (skips the
    m4a download + ffmpeg decode AND survives a poison/truncated m4a), else decode the m4a
    once and POPULATE the artifact for next time. The populate is best-effort — never fails
    the align. Returns a (1, N) float32 tensor either way."""
    pcm = storage.get_pcm16(audio_key)
    if pcm:
        _log("align.pcm_hit", audio_key=audio_key, bytes=len(pcm))
        return audiolib.pcm16_to_wav(pcm)
    audio_bytes = storage.get_audio(audio_key)
    wav = audiolib.decode_m4a_to_16k_mono(audio_bytes)
    storage.put_pcm16(audio_key, audiolib.float32_to_pcm16(wav))
    _log("align.pcm_miss", audio_key=audio_key)
    return wav


def _pcm16_chunks(wav, slice_sec: float = 0.5):
    """Yield the decoded 16 kHz wav as ~0.5 s s16le PCM slices. Many small pushes (vs one
    big buffer) are what make the streaming aligner emit per-sentence rows PROGRESSIVELY —
    a single push would finalize every sentence at once, defeating the point."""
    pcm = audiolib.float32_to_pcm16(wav)
    step = max(2, int(config.SAMPLE_RATE * slice_sec) * 2)  # bytes; s16le = 2 B/sample
    for i in range(0, len(pcm), step):
        yield pcm[i : i + step]


def _align_incremental(
    storage: AlignStorage,
    audio_key: str,
    speech_text: str,
    sentence_offsets: list[int],
    snippet_id: str,
    seg: int,
    force: bool,
) -> dict:
    """Batch /align over the stored m4a, run through the streaming engine so rows stream
    out as sentences finalize. Skips the download+decode on an already-aligned key (the
    common re-poll case), else decodes once and feeds the SAME `stream_align` driver the
    live tee uses — tagged `source="stored"` so the two stay distinguishable in logs."""
    tag = config.offsets_tag(sentence_offsets)
    if not force and storage.alignment_exists(audio_key, tag):
        _log("align.skip_exists", audio_key=audio_key, version=config.ALIGNER_VERSION, seg=seg)
        storage.insert_alignment_ready(snippet_id, seg, audio_key, done=True)
        return {"audio_key": audio_key, "cached": True, "object": config.align_object_key(audio_key, tag)}

    wav = _load_16k_wav(storage, audio_key)
    audio_sec = wav.size(1) / config.SAMPLE_RATE
    if audio_sec > config.MAX_AUDIO_SECONDS:
        # The cap the offline path enforces too; per-paragraph scope keeps it a backstop.
        raise ValueError(f"audio {audio_sec:.1f}s exceeds cap {config.MAX_AUDIO_SECONDS}s")

    summary: dict = {}
    for ev in stream_align(
        storage,
        audio_key,
        speech_text,
        sentence_offsets,
        _pcm16_chunks(wav),
        src_rate=config.SAMPLE_RATE,
        snippet_id=snippet_id,
        seg=seg,
        force=force,
        source="stored",
    ):
        if ev.get("done") or ev.get("cached"):
            summary = ev
    return {
        "audio_key": audio_key,
        "cached": bool(summary.get("cached")),
        "object": summary.get("object"),
        "audio_sec": summary.get("audio_sec"),
        "n_sentences": summary.get("n_sentences"),
        "quality": summary.get("quality"),
    }


def _align_offline(
    storage: AlignStorage,
    audio_key: str,
    speech_text: str,
    sentence_offsets: list[int],
    force: bool,
) -> dict:
    """Offline full-pass alignment for one key (no waiting client → no progressive rows).
    Used by --backfill and any warm-no-client align; faster than the streaming engine."""
    t0 = time.time()

    # The alignment key is pinned to BOTH the aligner version and the sentence
    # partition: a re-chunk (same audio, different offsets) must miss here and
    # re-align with the new offsets, not serve the stale folding.
    tag = config.offsets_tag(sentence_offsets)

    if not force and storage.alignment_exists(audio_key, tag):
        _log("align.skip_exists", audio_key=audio_key, version=config.ALIGNER_VERSION)
        return {"audio_key": audio_key, "cached": True, "object": config.align_object_key(audio_key, tag)}

    # Persist the inputs first so a later --backfill can recover them verbatim.
    storage.put_manifest(audio_key, speech_text, sentence_offsets)

    wav = _load_16k_wav(storage, audio_key)
    # NOTE: we deliberately do NOT cross-check against an ffprobe "source duration".
    # The audio is FRAGMENTED MP4, whose moov carries no overall duration, so
    # `ffprobe format=duration` reports only the first fragment (~1.024s) regardless
    # of the real length — which made the old check fire on EVERY clip (confirmed in
    # prod Sentry: source_sec=1.024 vs decoded_sec=54–116s). The decode is
    # authoritative, and audio≠text/truncation is caught by the confidence gate.

    result = align_waveform(wav, speech_text, sentence_offsets)
    payload = _clean_payload(result)
    obj = storage.put_alignment(audio_key, payload, tag)

    timing = result["_timing"]
    rtf = result["audio_sec"] / max(timing["emit_sec"] + timing["align_sec"], 1e-6)
    _log(
        "align.done",
        audio_key=audio_key,
        object=obj,
        audio_sec=result["audio_sec"],
        n_sentences=len(result["sentences"]),
        n_words=len(result["words"]),
        quality_ok=result["quality"]["ok"],
        low_conf_from_index=result["quality"]["low_conf_from_index"],
        mean_score=result["quality"]["mean_score"],
        span_coverage=result["quality"]["span_coverage"],
        rtf=round(rtf, 2),
        ms_total=round((time.time() - t0) * 1000),
        # PII (allowed for now): a per-sentence preview (start + text) so alignment
        # quality is eyeballable straight from the logs. Capped so a long paragraph
        # doesn't blow up the line; the full per-word data is in the stored object.
        preview=_sentence_preview(speech_text, sentence_offsets, result["sentences"]),
    )
    return {
        "audio_key": audio_key,
        "cached": False,
        "object": obj,
        "audio_sec": result["audio_sec"],
        "n_sentences": len(result["sentences"]),
        "quality": result["quality"],
    }


def _cumulative_sentences(live_events: list[dict], n_sent: int) -> list[dict]:
    """A full-length [{i,start,end}] array from the finalized-so-far events (pending
    sentences get null start/end). Self-contained per row, so a missed Realtime row
    can't desync the client — the next row carries the complete picture again."""
    arr = [{"i": k, "start": None, "end": None} for k in range(n_sent)]
    for e in live_events:
        if 0 <= e["i"] < n_sent:
            arr[e["i"]] = {"i": e["i"], "start": e["start"], "end": e["end"]}
    return arr


def stream_align(
    storage: AlignStorage,
    audio_key: str,
    speech_text: str,
    sentence_offsets: list[int],
    pcm_chunks,
    src_rate: int = 24000,
    snippet_id: str | None = None,
    seg: int | None = None,
    force: bool = False,
    source: str = "tee",
):
    """Drive a StreamingAligner from an iterable of PCM byte chunks.

    The ONE incremental engine, fed from EITHER source: the live TTS tee
    (`source="tee"`, 24 kHz PCM, /align/stream) OR a decoded stored m4a
    (`source="stored"`, 16 kHz PCM, the batch /align path via `_align_incremental`).
    The two inputs are the only irreducible difference; `source` just tags the logs.

    A blocking generator (run in a worker thread by the endpoint, or iterated to
    completion by the batch path): for each push that finalizes sentences it inserts an
    incremental `done=false` alignment_ready row AND yields the batch (for the response
    stream / logging); at stream end it writes the SAME content-addressed object the
    offline path writes (so later plays are warm Phase-1 hits) and a final `done=true`
    row. Any failure degrades to the estimate floor (spec invariant); the caller swallows
    it (the live endpoint) or surfaces it as a 422/500 (the batch route).
    """
    tag = config.offsets_tag(sentence_offsets)

    if not force and storage.alignment_exists(audio_key, tag):
        # Already warm (a concurrent batch/earlier stream won) — just nudge + stop;
        # don't re-run synthesis-time compute.
        _log("align.stream_skip_exists", audio_key=audio_key, seg=seg, source=source)
        if snippet_id is not None and seg is not None:
            storage.insert_alignment_ready(snippet_id, seg, audio_key, done=True)
        yield {"cached": True, "object": config.align_object_key(audio_key, tag)}
        return

    if not inflight.claim(audio_key, tag, force_producer=(source == "synth")):
        # A concurrent align of this exact clip is already in flight on THIS instance (a
        # backstop /align re-poll racing the live producer). DEFER: nudge the client to keep
        # waiting and let the in-flight align write the rows + object — don't burn a second
        # torch pass that steals CPU from the producer's live finalization.
        _log("align.stream_inflight_defer", audio_key=audio_key, seg=seg, source=source)
        if snippet_id is not None and seg is not None:
            storage.insert_alignment_ready(snippet_id, seg, audio_key, done=False)
        yield {"deferred": True}
        return

    try:
        yield from _run_stream_align(
            storage, audio_key, speech_text, sentence_offsets, pcm_chunks,
            src_rate, snippet_id, seg, source, tag,
        )
    finally:
        inflight.release(audio_key, tag)


def _run_stream_align(
    storage, audio_key, speech_text, sentence_offsets, pcm_chunks,
    src_rate, snippet_id, seg, source, tag,
):
    """The streaming-align body — runs only after stream_align claims the single-flight slot
    (released in its finally). Unchanged from the original inline implementation."""
    # Local import keeps the torch dependency off the module's import path.
    from .streaming import StreamingAligner

    t0 = time.time()
    storage.put_manifest(audio_key, speech_text, sentence_offsets)
    sa = StreamingAligner(speech_text, sentence_offsets, src_rate=src_rate)
    n_sent = len(sentence_offsets)
    _log("align.stream_start", audio_key=audio_key, seg=seg, src_rate=src_rate, source=source)

    n_finalized = 0
    for chunk in pcm_chunks:
        events = sa.push_pcm(chunk)
        if events:
            n_finalized += len(events)
            if snippet_id is not None and seg is not None:
                # Push the CUMULATIVE full-length sentence array (real for finalized, null
                # for pending) + the audio synthesized so far. The client applies it as a
                # partial alignment directly — its null-start trust boundary uses real
                # times for the finalized prefix and the estimate for the rest, no refetch.
                storage.insert_alignment_ready(
                    snippet_id,
                    seg,
                    audio_key,
                    sentences=_cumulative_sentences(sa.live_events, n_sent),
                    done=False,
                    audio_sec=round(sa.consumed_audio_sec, 3),
                )
            yield {"sentences": events}

    result = sa.finish()
    payload = _clean_payload(result)
    obj = storage.put_alignment(audio_key, payload, tag)
    if snippet_id is not None and seg is not None:
        storage.insert_alignment_ready(
            snippet_id, seg, audio_key, done=True, audio_sec=result["audio_sec"]
        )

    audio_sec = result["audio_sec"]
    wall = time.time() - t0
    _log(
        "align.stream_done",
        audio_key=audio_key,
        object=obj,
        seg=seg,
        snippet_id=snippet_id,
        source=source,
        audio_sec=audio_sec,
        n_sentences=len(result["sentences"]),
        n_finalized_live=n_finalized,
        quality_ok=result["quality"]["ok"],
        low_conf_from_index=result["quality"]["low_conf_from_index"],
        # Wall time vs audio: <1 means we kept ahead of realtime (and far ahead of the
        # ~4× synth-rate playhead). The lead is what makes the cold path land live.
        wall_sec=round(wall, 2),
        rtf_wall=round(audio_sec / max(wall, 1e-6), 2),
        preview=_sentence_preview(speech_text, sentence_offsets, result["sentences"]),
    )
    yield {
        "done": True,
        "object": obj,
        "audio_sec": audio_sec,
        "n_sentences": len(result["sentences"]),
        "quality": result["quality"],
    }


def backfill(storage: AlignStorage, force: bool = False) -> None:
    """Align every cached audio key missing an up-to-date alignment.

    NOTE: backfill needs each key's speech_text + sentence_offsets, which it cannot
    re-derive (Python must not re-segment — spec §8). It reads a sidecar manifest
    `{key}.align.src.json` ({speech_text, sentence_offsets}) written by the app's
    eager-warm path, so backfill is self-describing. Keys without a manifest are
    skipped (logged) — they get aligned on their next play via the read-through.
    """
    keys = storage.list_audio_keys()
    _log("backfill.start", n_keys=len(keys), force=force)
    aligned = skipped = failed = 0
    for key in keys:
        try:
            # Read the manifest FIRST — the exists-check needs the offsets_tag, which
            # comes from the manifest's sentence_offsets (the alignment key embeds it).
            manifest = _read_manifest(storage, key)
            if manifest is None:
                _log("backfill.no_manifest", audio_key=key)
                skipped += 1
                continue
            tag = config.offsets_tag(manifest["sentence_offsets"])
            if not force and storage.alignment_exists(key, tag):
                skipped += 1
                continue
            align_key(storage, key, manifest["speech_text"], manifest["sentence_offsets"], force=force)
            aligned += 1
        except AudioNotFound:
            # Manifest without audio (never written / evicted) — nothing to align. A skip,
            # not a failure: don't burn a Sentry error on it.
            _log("backfill.audio_missing", audio_key=key)
            skipped += 1
        except Exception as e:  # noqa: BLE001 — backfill must not abort on one key
            failed += 1
            _log("backfill.failed", audio_key=key, error=str(e)[:200])
            capture(e, audio_key=key, phase="backfill")
    _log("backfill.done", aligned=aligned, skipped=skipped, failed=failed)


def _read_manifest(storage: AlignStorage, audio_key: str) -> dict | None:
    import httpx

    url = storage._object_url(f"{audio_key}.align.src.json")  # noqa: SLF001 — internal helper
    try:
        r = storage._client.get(url, headers=storage._headers())  # noqa: SLF001
        if r.status_code != 200:
            return None
        m = r.json()
        if "speech_text" in m and "sentence_offsets" in m:
            return m
        return None
    except (httpx.HTTPError, ValueError):
        return None


def main(argv: list[str] | None = None) -> int:
    import argparse

    ap = argparse.ArgumentParser(description="Forced-alignment backfill / one-off align")
    ap.add_argument("--backfill", action="store_true", help="align all cached audio keys missing alignment")
    ap.add_argument("--force", action="store_true", help="re-align even if an alignment exists")
    args = ap.parse_args(argv)

    storage = AlignStorage()
    if args.backfill:
        backfill(storage, force=args.force)
        return 0
    print("nothing to do (pass --backfill)", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
