import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { synthesizeSpeech, streamSpeechFmp4, type StreamMarks } from "@/lib/tts";
import { resolveModel, resolveSlot, voiceNameFor } from "@/lib/tts-config";
import { getUserTtsModel } from "@/lib/db";
import { getUserSubscription } from "@/lib/subscription-access";
import { canUseAudio } from "@/lib/subscription";
import { audioCacheKey, getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { bufferedAudioResponse, wantsBufferedAudio, streamAudioHeaders } from "@/lib/tts-http";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
export const maxDuration = 300;

// Preview TTS — speak arbitrary (small) text that is NOT persisted yet. Used
// by the Refine tab to play refined paragraphs WHILE the refinement streams,
// before the user accepts it.
//
// Content-addressed into the SAME cache as snippet TTS (same key derivation:
// model + voice + format + text), which is the point: a paragraph played
// during preview pre-warms the exact cache entry the accepted snippet's
// paragraph queue will request — preview listening makes post-accept playback
// instant instead of wasted work.
//
// Two protocols:
//   POST ?stream=1 {text}  -> serve the fMP4 AUDIO directly (hit -> buffered/Range
//     with X-Audio-Duration; miss native -> buffered synth; miss MSE -> streamed
//     fragments), caching onComplete. The refine live-playback path: the audio
//     engine fetches each streamed paragraph as a clip, text in the body so a cache
//     miss can synthesize (a hash GET can't reverse to text). Mirrors the snippet
//     TTS route minus the snippet lookup + forced alignment.
//   POST {text}            -> synthesize (or hit cache), store, return {v: <hash>}
//   GET  ?v=<hash>         -> serve the cached fMP4 buffered/Range-aware; 404 on miss
//
// Either way the cache is content-addressed by the SAME key derivation as snippet
// TTS, so a clip warmed here pre-warms the exact entry the post-promote snippet
// queue will request — the handoff is a cache hit, no re-synth.
//
// Bounded: auth required, text capped (one paragraph, not a document), and
// rate-limited per user (synthesis is the expensive call).
const MAX_PREVIEW_CHARS = 8000;
const RATE_LIMIT = 30; // synth requests / minute / user
const RATE_WINDOW_MS = 60_000;

export const POST = withLogging(async (req) => {
  const t0 = performance.now();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Tier gate (same boundary as the snippet TTS route): `free` is the only tier
  // without audio. Without this a lapsed user blocked at the snippet route could
  // still run paid synthesis through preview.
  if (!canUseAudio(await getUserSubscription(session.user.id))) {
    return NextResponse.json({ error: "Subscription required" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return NextResponse.json({ error: "Nothing to speak" }, { status: 400 });
  }
  if (text.length > MAX_PREVIEW_CHARS) {
    return NextResponse.json({ error: "Text too long for preview" }, { status: 413 });
  }

  const stream = new URL(req.url).searchParams.get("stream") === "1";
  // Voice (validated ?voice → default). Same key derivation as the snippet route,
  // so a refine-preview clip pre-warms the exact voice-specific entry the accepted
  // snippet's queue will request. Also drives the Settings voice-sample button.
  const model = resolveModel(await getUserTtsModel(session.user.id));
  const voice = voiceNameFor(model, resolveSlot(new URL(req.url).searchParams.get("voice")));
  const key = audioCacheKey(text, voice, model);

  // Cache hit costs nothing — only gate actual synthesis.
  const cached = await getCachedAudio(key);
  if (cached) {
    logger.info("tts.preview", { chars: text.length, cached: true, stream, ms: Math.round(performance.now() - t0) });
    // Stream mode serves the AUDIO (the engine fetches this as a clip); the warm
    // protocol just confirms the key.
    return stream ? bufferedAudioResponse(cached, req) : NextResponse.json({ v: key });
  }

  if (!rateLimit(`tts-preview:${session.user.id}`, RATE_LIMIT, RATE_WINDOW_MS)) {
    return NextResponse.json({ error: "Too many preview requests" }, { status: 429 });
  }

  try {
    // Stream mode, MSE client: stream fragments (~1s to first sound) and cache the
    // complete buffer onComplete — parity with the snippet route's cold-miss path.
    if (stream && !wantsBufferedAudio(req)) {
      const marks: StreamMarks = {};
      const body = await streamSpeechFmp4(text, {
        voice,
        model,
        marks,
        onComplete: async (audio) => {
          await putCachedAudio(key, audio); // within the stream lifecycle -> lands before freeze
          logger.info("tts.preview", {
            chars: text.length, bytes: audio.length, cached: false, stream: true,
            ms_ttfa: Math.round(marks.ttfaMs ?? 0), ms: Math.round(performance.now() - t0),
          });
        },
      });
      return new NextResponse(body, { status: 200, headers: streamAudioHeaders() });
    }

    // Warm protocol, or a native/Range stream client (iOS can't play a chunked
    // stream): synthesize the whole clip buffered, cache it.
    const audio = await synthesizeSpeech(text, { voice, model });
    await putCachedAudio(key, audio);
    logger.info("tts.preview", {
      chars: text.length, bytes: audio.length, cached: false, stream,
      ms: Math.round(performance.now() - t0),
    });
    return stream ? bufferedAudioResponse(audio, req) : NextResponse.json({ v: key });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("tts.preview_failed", { error: message, ms: Math.round(performance.now() - t0) });
    return NextResponse.json({ error: "Preview synthesis failed" }, { status: 502 });
  }
});

export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Same tier gate as POST — a cached clip can't be replayed by a lapsed user.
  if (!canUseAudio(await getUserSubscription(session.user.id))) {
    return NextResponse.json({ error: "Subscription required" }, { status: 403 });
  }

  const v = new URL(req.url).searchParams.get("v") ?? "";
  if (!/^[0-9a-f]{64}$/.test(v)) {
    return NextResponse.json({ error: "Bad version token" }, { status: 400 });
  }

  // Serve ONLY from cache — synthesis happens in POST. The hash IS the content
  // address, so this response is immutable-cacheable like the snippet routes.
  const cached = await getCachedAudio(v);
  if (!cached) {
    return NextResponse.json({ error: "Not generated" }, { status: 404 });
  }
  return bufferedAudioResponse(cached, req);
});
