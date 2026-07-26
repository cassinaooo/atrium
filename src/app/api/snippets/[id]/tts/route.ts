import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { streamSpeechFmp4, synthesizeSpeech, type StreamMarks } from "@/lib/tts";
import { resolveModel, resolveSlot, voiceNameFor } from "@/lib/tts-config";
import { getUserTtsModel } from "@/lib/db";
import { audioCacheKey, getCachedAudio, putCachedAudio, spokenTextForSnippet } from "@/lib/audio-cache";
import { bufferedAudioResponse, wantsBufferedAudio, streamAudioHeaders } from "@/lib/tts-http";
import { TTS_SAMPLE_RATE } from "@/lib/fmp4";
import { renderClip } from "@/lib/render-clip";
import { requestAlign, startAlignStream, prewarmAligner, relaySynthFmp4 } from "@/lib/aligner-client";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { getUserSubscription } from "@/lib/subscription-access";
import { canUseAudio } from "@/lib/subscription";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// Streamed cache-miss generation runs at ~3.5x real time; allow long snippets
// to finish. 300s needs a Pro plan — on Hobby it's capped at 60s and a very
// long stream would truncate (the client still plays what arrived).
export const maxDuration = 300;

// Upper bound on the text handed to the paid Gemini synthesis in a SINGLE call.
// `body_markdown` is uncapped at save time (the DB column is unbounded `text`),
// so without this a user could save a multi-megabyte passage and drive an
// arbitrarily large/expensive synthesis via the whole-snippet (no `?seg`) path
// on every request. The per-paragraph `?seg` path is already bounded by
// plan-reading's 90s split, so this only guards the whole-snippet branch; a
// snippet past the ceiling is played paragraph-by-paragraph (?seg) instead.
const MAX_SNIPPET_TTS_CHARS = 50_000;

// Audio is AAC-LC in a FRAGMENTED MP4 — the one format that streams on iOS
// (ManagedMediaSource) AND Android (MSE) AND plays in a native <audio>. It's
// content-addressed-cached in Supabase Storage, so Gemini is called once per
// unique (text + voice + model + format).
//   Cache HIT          -> serve the stored fMP4 buffered, Range-aware.
//   Cache MISS, MSE     -> STREAM fragments from Gemini (~1s to first sound).
//   Cache MISS, native  -> synthesize the whole clip buffered (iOS native can't
//                          play a chunked stream), cache it, serve Range-aware.
export const GET = withLogging(async (req, ctx) => {
  // Per-stage timing folded into the snippet.tts log line (read via
  // `vercel logs --json | jq`).
  const t0 = performance.now();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tAuth = performance.now();

  // Tier gate (defense-in-depth; the client also hides the player for `free`).
  // `free` is the only tier without TTS — so a cached/downloaded clip can't be
  // replayed by a lapsed user hitting the route directly.
  if (!canUseAudio(await getUserSubscription(session.user.id))) {
    return NextResponse.json({ error: "Subscription required" }, { status: 403 });
  }

  const { id } = await ctx!.params!;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const tDb = performance.now();

  // ?seg=N → speak only paragraph N (for paragraph-by-paragraph playback). The
  // segmenter is shared with the view page so its ?v= cache token matches this
  // key — both segment the ACTIVELY-READ markdown (refined when present, see
  // reading-markdown.ts). Otherwise speak the whole snippet (override-aware).
  // ?seg=N → speak paragraph N via renderClip (the single identity source shared with
  // the /align route + marker stream); otherwise speak the whole snippet.
  // The user's chosen voice rides the URL as ?voice (client-supplied, validated
  // against the allowlist → falls back to the default for absent/unknown). It
  // folds into the audio cache key + synthesis so each voice caches separately.
  // The MODEL is server-authoritative (per-user, part of the cache key); the SLOT
  // rides ?voice as a client cache-buster. voiceName = f(model, slot).
  const model = resolveModel(await getUserTtsModel(session.user.id));
  const slot = resolveSlot(new URL(req.url).searchParams.get("voice"));
  const voice = voiceNameFor(model, slot);

  const segParam = new URL(req.url).searchParams.get("seg");
  let text: string;
  let segIndex: number | null = null;
  let segOffsets: number[] = [];
  let segClipKey: string | null = null;
  if (segParam !== null) {
    const clip = renderClip(snippet, Number(segParam), voice, model);
    if (!clip) {
      return NextResponse.json({ error: "No such segment" }, { status: 400 });
    }
    text = clip.spoken;
    segOffsets = clip.offsets;
    segIndex = clip.seg;
    segClipKey = clip.clipKey;
  } else {
    text = spokenTextForSnippet(snippet);
    // Whole-snippet synthesis is the one path not bounded by the ?seg split —
    // cap it so an oversized passage can't drive unbounded TTS cost per request.
    if (text.length > MAX_SNIPPET_TTS_CHARS) {
      return NextResponse.json(
        { error: "Passage too long for whole-snippet audio; play it paragraph by paragraph." },
        { status: 413 }
      );
    }
  }

  if (!text.trim()) {
    return NextResponse.json({ error: "Nothing to read" }, { status: 400 });
  }
  const tText = performance.now();

  try {
    // Per-seg: the clipKey renderClip already derived. Whole-snippet: derive it here.
    const key = segClipKey ?? audioCacheKey(text, voice, model);

    // Eager-warm forced alignment for this paragraph: once the audio exists, fire
    // a non-blocking align request so a cold synth warms alignment too (spec §3e)
    // — no second visit needed. Per-paragraph only, and only when the feature is
    // on. Best-effort; never affects the audio response.
    const warmAlign = () => {
      if (!isAlignmentEnabled() || segIndex === null) return;
      void requestAlign({
        audio_key: key,
        speech_text: text,
        sentence_offsets: segOffsets,
        snippet_id: id,
        seg: segIndex,
      });
    };

    // Cache hit: serve the stored fMP4 buffered (no Gemini), Range-aware.
    const cached = await getCachedAudio(key);
    const tCacheGet = performance.now();
    if (cached) {
      logger.info("snippet.tts", {
        id, chars: text.length, bytes: cached.length, voice,
        cached: true, streamed: false,
        ms_db: Math.round(tDb - tAuth),
        ms_cache_get: Math.round(tCacheGet - tText),
        ms_total: Math.round(performance.now() - t0),
      });
      // Audio is cached but its alignment might not be (e.g. pre-feature cache, or
      // a version bump) — warm it so the next read is a hit.
      warmAlign();
      return bufferedAudioResponse(cached, req);
    }

    // Cache miss for a native/iOS client (Range or ?buffered=1): iOS can't play
    // a chunked stream, so synthesize the WHOLE clip buffered, cache it, serve
    // it Range-aware.
    if (wantsBufferedAudio(req)) {
      const audio = await synthesizeSpeech(text, { voice, model });
      await putCachedAudio(key, audio);
      logger.info("snippet.tts", {
        id, chars: text.length, bytes: audio.length, voice,
        cached: false, streamed: false, buffered: true,
        ms_db: Math.round(tDb - tAuth), ms_total: Math.round(performance.now() - t0),
      });
      warmAlign();
      return bufferedAudioResponse(audio, req);
    }

    // Cache miss, MSE/MMS streaming, per-paragraph: RELAY the aligner's /synth — one process
    // synthesizes + encodes + forced-aligns, so alignment is computed against exactly the
    // audio we serve and lands live (no second PCM hop). The relay streams fMP4 fragments to
    // the client incrementally and writes the cache itself onComplete (Vercel owns the
    // write). No feature flag: it engages wherever the aligner is reachable (ALIGNER_URL set
    // — i.e. preview + prod), and DECLINES (returns null) when ALIGNER_URL is absent
    // (local/CI), the aligner 502s, or a connection fails — so we fall straight through to
    // the local synth below, never a silent regression (HARD #5). Per-paragraph only (the
    // aligner aligns a paragraph); whole-snippet + native keep the local path.
    if (segIndex !== null) {
      const relay = await relaySynthFmp4(
        {
          audio_key: key,
          speech_text: text,
          sentence_offsets: segOffsets,
          snippet_id: id,
          seg: segIndex,
          voice,
          model,
        },
        {
          onComplete: async (audio) => {
            await putCachedAudio(key, audio); // within the stream lifecycle -> lands before freeze
            logger.info("snippet.tts", {
              id, chars: text.length, bytes: audio.length, voice,
              cached: false, streamed: true, relay: true,
              ms_db: Math.round(tDb - tAuth),
              ms_total: Math.round(performance.now() - t0),
            });
          },
        }
      );
      if (relay) {
        return new NextResponse(relay, { status: 200, headers: streamAudioHeaders() });
      }
      // Relay declined -> fall through to local synth (the aligner also handles alignment
      // via its own backstop, so we don't double-tee here).
      logger.info("snippet.tts_relay_fallback", { id, seg: segIndex });
    }

    // Cache miss, MSE/MMS: stream fragments from Gemini. resolveProjectAndToken
    // runs inside streamSpeechFmp4 BEFORE the stream is returned, so a credential
    // failure rejects here -> 500. Errors mid-stream surface as a media error.
    //
    // Phase-2 streaming alignment: tee the raw 24 kHz PCM to /align/stream so this
    // cold paragraph's real timestamps land DURING the first play (not a play later).
    // Per-paragraph + feature-gated; decoupled + best-effort (a dead aligner can't
    // stall the audio). Pre-warm the scale-to-zero instance in parallel with TTFA.
    const alignTee =
      isAlignmentEnabled() && segIndex !== null
        ? (prewarmAligner(),
          startAlignStream({
            audio_key: key,
            speech_text: text,
            sentence_offsets: segOffsets,
            snippet_id: id,
            seg: segIndex,
            src_rate: TTS_SAMPLE_RATE,
          }))
        : null;
    const marks: StreamMarks = {};
    const stream = await streamSpeechFmp4(text, {
      voice,
      model,
      marks,
      onPcm: alignTee?.onPcm,
      onComplete: async (audio) => {
        // Send the buffered PCM to the streaming aligner and AWAIT the upload (within the
        // stream lifecycle, like the cache write) so the body lands before the function
        // freezes; the aligner then writes the canonical object + rows server-side.
        const teeUpload = alignTee?.end();
        await putCachedAudio(key, audio); // within the stream lifecycle -> lands before freeze
        await teeUpload;
        // Only batch-warm when NOT streaming: the stream writes the same object itself,
        // and a failed stream is recovered by the read-through's 204 -> batch path.
        if (!alignTee) warmAlign();
        logger.info("snippet.tts", {
          id, chars: text.length, bytes: audio.length, voice,
          cached: false, streamed: true,
          ms_db: Math.round(tDb - tAuth),
          ms_cache_get: Math.round(tCacheGet - tText),
          ms_token: Math.round(marks.tokenMs ?? 0),
          ms_ttfa: Math.round(marks.ttfaMs ?? 0), // time-to-first-audio
          ms_gen: Math.round(marks.totalMs ?? 0), // full generation + encode
          ms_total: Math.round(performance.now() - t0),
        });
      },
    });
    return new NextResponse(stream, { status: 200, headers: streamAudioHeaders() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.tts_failed", { id, error: message, ms: Math.round(performance.now() - t0) });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
