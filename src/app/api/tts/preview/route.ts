import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { synthesizeSpeech, DEFAULT_VOICE, TTS_MODEL } from "@/lib/tts";
import { audioCacheKey, getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { bufferedAudioResponse } from "@/lib/tts-http";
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
// Two-step protocol (the audio element needs a GET url):
//   POST {text}  -> synthesize (or hit cache), store, return {v: <hash>}
//   GET  ?v=<hash> -> serve the cached fMP4 buffered/Range-aware; 404 on miss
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

  const body = await req.json().catch(() => ({}));
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return NextResponse.json({ error: "Nothing to speak" }, { status: 400 });
  }
  if (text.length > MAX_PREVIEW_CHARS) {
    return NextResponse.json({ error: "Text too long for preview" }, { status: 413 });
  }

  const key = audioCacheKey(text, DEFAULT_VOICE, TTS_MODEL);

  // Cache hit costs nothing — only gate actual synthesis.
  const cached = await getCachedAudio(key);
  if (cached) {
    logger.info("tts.preview", { chars: text.length, cached: true, ms: Math.round(performance.now() - t0) });
    return NextResponse.json({ v: key });
  }

  if (!rateLimit(`tts-preview:${session.user.id}`, RATE_LIMIT, RATE_WINDOW_MS)) {
    return NextResponse.json({ error: "Too many preview requests" }, { status: 429 });
  }

  try {
    const audio = await synthesizeSpeech(text, { voice: DEFAULT_VOICE });
    await putCachedAudio(key, audio);
    logger.info("tts.preview", {
      chars: text.length, bytes: audio.length, cached: false,
      ms: Math.round(performance.now() - t0),
    });
    return NextResponse.json({ v: key });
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
