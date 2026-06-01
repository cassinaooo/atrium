import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getShareForRecipient } from "@/lib/shares-db";
import type { SnippetPayload } from "@/lib/share-payload";
import { streamSpeechMp3, synthesizeSpeech, DEFAULT_VOICE, TTS_MODEL } from "@/lib/tts";
import { audioCacheKey, getCachedMp3, putCachedMp3, spokenTextForSnippet } from "@/lib/audio-cache";
import { bufferedAudioResponse, wantsBufferedAudio } from "@/lib/tts-http";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
export const maxDuration = 300;

// In-tab playback of a SHARED snippet, before the recipient accepts it. Same
// content-addressed cache as the snippet route (src/app/api/snippets/[id]/tts —
// the canonical, timing-instrumented version): because the share payload copies
// the spoken text verbatim, the key matches the sender's, so this is normally a
// cache HIT (no Gemini call). Whole-snippet only (no ?seg paragraph mode).
export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const share = await getShareForRecipient(session.user.id, id);
  if (!share || share.item_type !== "snippet") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const text = spokenTextForSnippet(share.payload as SnippetPayload);
  if (!text.trim()) {
    return NextResponse.json({ error: "Nothing to read" }, { status: 400 });
  }

  try {
    const key = audioCacheKey(text, DEFAULT_VOICE, TTS_MODEL);

    const cachedMp3 = await getCachedMp3(key);
    if (cachedMp3) {
      logger.info("share.tts", { id, bytes: cachedMp3.length, cached: true, streamed: false });
      return bufferedAudioResponse(cachedMp3, req);
    }

    // Native/iOS client (Range or ?buffered=1) can't play a chunked stream —
    // synthesize the whole clip, cache it, serve buffered. See tts-http.ts.
    if (wantsBufferedAudio(req)) {
      const mp3 = await synthesizeSpeech(text, { voice: DEFAULT_VOICE });
      await putCachedMp3(key, mp3);
      logger.info("share.tts", { id, bytes: mp3.length, cached: false, streamed: false, buffered: true });
      return bufferedAudioResponse(mp3, req);
    }

    const stream = await streamSpeechMp3(text, {
      voice: DEFAULT_VOICE,
      onComplete: async (mp3) => {
        await putCachedMp3(key, mp3);
        logger.info("share.tts", { id, bytes: mp3.length, cached: false, streamed: true });
      },
    });
    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("share.tts_failed", { id, error: message });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
