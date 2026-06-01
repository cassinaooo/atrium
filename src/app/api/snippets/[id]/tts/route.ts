import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { streamSpeechMp3, synthesizeSpeech, DEFAULT_VOICE, TTS_MODEL, type StreamMarks } from "@/lib/tts";
import { audioCacheKey, getCachedMp3, putCachedMp3, spokenTextForSnippet } from "@/lib/audio-cache";
import { bufferedAudioResponse, wantsBufferedAudio } from "@/lib/tts-http";
import { segmentMarkdown } from "@/lib/markdown-segments";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// Streamed cache-miss generation runs at ~3.5x real time; allow long snippets
// to finish. 300s needs a Pro plan — on Hobby it's capped at 60s and a very
// long stream would truncate (the client still plays what arrived).
export const maxDuration = 300;

// Audio is MP3 (fits Vercel's 4.5 MB buffered-response cap, where WAV wouldn't)
// and content-addressed-cached in Supabase Storage, so Gemini is called once
// per unique (text + voice + model); edits change the text -> new key.
// Cache HIT  -> serve the stored MP3 buffered (fast).
// Cache MISS -> STREAM straight from Gemini's streamGenerateContent so playback
//               starts in ~1s instead of waiting ~13s, teeing the full result
//               into the cache as the stream finishes.
export const GET = withLogging(async (req, ctx) => {
  // Per-stage timing folded into the snippet.tts log line (read via
  // `vercel logs --json | jq`). withLogging already emits total api.response ms;
  // these break down where a slow request actually spent its time.
  const t0 = performance.now();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tAuth = performance.now();

  const { id } = await ctx!.params!;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const tDb = performance.now();

  // ?seg=N → speak only paragraph N (for paragraph-by-paragraph playback). The
  // segmenter is shared with the view page so its ?v= cache token matches this
  // key. Otherwise speak the whole snippet (override-aware).
  const segParam = new URL(req.url).searchParams.get("seg");
  let text: string;
  if (segParam !== null) {
    const i = Number(segParam);
    const segments = segmentMarkdown(snippet.body_markdown);
    if (!Number.isInteger(i) || i < 0 || i >= segments.length) {
      return NextResponse.json({ error: "No such segment" }, { status: 400 });
    }
    text = segments[i].spoken;
  } else {
    text = spokenTextForSnippet(snippet);
  }

  if (!text.trim()) {
    return NextResponse.json({ error: "Nothing to read" }, { status: 400 });
  }
  const tText = performance.now();

  const audioHeaders = {
    "Content-Type": "audio/mpeg",
    // Let the runtime set Content-Length (it can't for a stream anyway); a
    // hand-set value can mismatch delivered bytes under transfer-encoding.
    //
    // The client requests a CONTENT-ADDRESSED URL (?v=<hash of spoken text +
    // voice + model>), so a given URL's audio never changes — cache it hard in
    // the user's browser. `private` keeps it out of shared/CDN caches (it's
    // per-user audio behind auth). Editing the snippet changes the hash => new
    // URL => the browser fetches fresh. A replay of unchanged audio is served
    // from the browser with zero network.
    "Cache-Control": "private, max-age=31536000, immutable",
  };

  try {
    const key = audioCacheKey(text, DEFAULT_VOICE, TTS_MODEL);

    // Cache hit: serve the stored MP3 buffered (no Gemini, no streaming needed).
    const cachedMp3 = await getCachedMp3(key);
    const tCacheGet = performance.now();
    if (cachedMp3) {
      logger.info("snippet.tts", {
        id,
        chars: text.length,
        bytes: cachedMp3.length,
        voice: DEFAULT_VOICE,
        cached: true,
        streamed: false,
        ms_db: Math.round(tDb - tAuth),
        ms_cache_get: Math.round(tCacheGet - tText),
        ms_total: Math.round(performance.now() - t0),
      });
      // Range-aware buffered response — iOS native <audio> needs Content-Length.
      return bufferedAudioResponse(cachedMp3, req);
    }

    // Cache miss for a native/iOS client (Range header or ?buffered=1): iOS
    // can't play a chunked stream, so synthesize the WHOLE clip, cache it, and
    // serve it buffered (with Content-Length + Range). Slower first play, but it
    // actually plays and the immutable response caches for instant replays.
    if (wantsBufferedAudio(req)) {
      const mp3 = await synthesizeSpeech(text, { voice: DEFAULT_VOICE });
      await putCachedMp3(key, mp3);
      logger.info("snippet.tts", {
        id,
        chars: text.length,
        bytes: mp3.length,
        voice: DEFAULT_VOICE,
        cached: false,
        streamed: false,
        buffered: true,
        ms_db: Math.round(tDb - tAuth),
        ms_total: Math.round(performance.now() - t0),
      });
      return bufferedAudioResponse(mp3, req);
    }

    // Cache miss: stream from Gemini. resolveProjectAndToken runs inside
    // streamSpeechMp3 BEFORE the stream is returned, so a credential failure
    // rejects here -> 500 (the prod failure mode we care about). Errors mid-
    // stream surface to the client as an <audio> error instead.
    const marks: StreamMarks = {};
    const stream = await streamSpeechMp3(text, {
      voice: DEFAULT_VOICE,
      marks,
      onComplete: async (mp3) => {
        await putCachedMp3(key, mp3); // within the stream lifecycle -> lands before freeze
        logger.info("snippet.tts", {
          id,
          chars: text.length,
          bytes: mp3.length,
          voice: DEFAULT_VOICE,
          cached: false,
          streamed: true,
          ms_db: Math.round(tDb - tAuth),
          ms_cache_get: Math.round(tCacheGet - tText),
          ms_token: Math.round(marks.tokenMs ?? 0),
          ms_ttfa: Math.round(marks.ttfaMs ?? 0), // time-to-first-audio
          ms_gen: Math.round(marks.totalMs ?? 0), // full generation + encode
          ms_total: Math.round(performance.now() - t0),
        });
      },
    });
    return new NextResponse(stream, { status: 200, headers: audioHeaders });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.tts_failed", { id, error: message, ms: Math.round(performance.now() - t0) });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
