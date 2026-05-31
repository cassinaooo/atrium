import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { synthesizeSpeech, markdownToSpeakableText, DEFAULT_VOICE, TTS_MODEL } from "@/lib/tts";
import { audioCacheKey, getCachedMp3, putCachedMp3 } from "@/lib/audio-cache";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// Long snippets (~1500 words) take ~10-15s to synthesize + encode; the default
// function timeout is too short, so extend it.
export const maxDuration = 60;

// Audio is synthesized to MP3 (fits Vercel's 4.5 MB response cap, where WAV
// would not) and content-addressed-cached in Supabase Storage, so we only call
// Gemini once per unique (text + voice + model). Edits change the text -> new
// cache key -> regenerate. Returned as audio/mpeg for the <audio> element.
export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Prefer the hand-tuned speech_text override; otherwise derive plain spoken
  // text from the canonical markdown so asterisks / hashes aren't read aloud.
  const text =
    snippet.speech_text && snippet.speech_text.trim()
      ? snippet.speech_text
      : markdownToSpeakableText(snippet.body_markdown);

  if (!text.trim()) {
    return NextResponse.json({ error: "Nothing to read" }, { status: 400 });
  }

  try {
    const key = audioCacheKey(text, DEFAULT_VOICE, TTS_MODEL);
    let mp3 = await getCachedMp3(key);
    const cached = mp3 !== null;
    if (!mp3) {
      mp3 = await synthesizeSpeech(text, { voice: DEFAULT_VOICE });
      await putCachedMp3(key, mp3); // best-effort; never blocks the response
    }
    logger.info("snippet.tts", { id, chars: text.length, bytes: mp3.length, voice: DEFAULT_VOICE, cached });
    return new NextResponse(new Uint8Array(mp3), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        // Let the runtime set Content-Length; a hand-set value can mismatch the
        // delivered bytes if the platform transfer-encodes the response.
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.tts_failed", { id, error: message });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
