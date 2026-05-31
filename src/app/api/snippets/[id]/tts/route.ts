import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { synthesizeSpeech, markdownToSpeakableText, DEFAULT_VOICE } from "@/lib/tts";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// POC scope: no caching — every Play regenerates. Cost on a single snippet is
// cents. Audio is returned as a WAV blob the client plays via <audio>.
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
    const wav = await synthesizeSpeech(text, { voice: DEFAULT_VOICE });
    logger.info("snippet.tts", { id, chars: text.length, bytes: wav.length, voice: DEFAULT_VOICE });
    return new NextResponse(new Uint8Array(wav), {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(wav.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.tts_failed", { id, error: message });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
