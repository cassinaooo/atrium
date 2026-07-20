import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getShareForRecipient } from "@/lib/shares-db";
import type { SnippetPayload } from "@/lib/share-payload";
import { streamSpeechFmp4, synthesizeSpeech } from "@/lib/tts";
import { resolveModel, resolveSlot, voiceNameFor } from "@/lib/tts-config";
import { getUserTtsModel } from "@/lib/db";
import { audioCacheKey, getCachedAudio, putCachedAudio, spokenTextForSnippet } from "@/lib/audio-cache";
import { bufferedAudioResponse, wantsBufferedAudio, streamAudioHeaders } from "@/lib/tts-http";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
export const maxDuration = 300;

// In-tab playback of a SHARED snippet, before the recipient accepts it. Same
// AAC/fMP4 content-addressed cache as the snippet route (src/app/api/snippets/
// [id]/tts — the canonical, timing-instrumented version): because the share
// payload copies the spoken text verbatim, the key matches the sender's, so
// this is normally a cache HIT (no Gemini call). Whole-snippet only (no ?seg).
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

  // The RECIPIENT hears the shared snippet in THEIR chosen voice (validated ?voice
  // → default). A non-default voice is a cache miss vs. the sender's clip and
  // synthesizes fresh; the default is the usual sender-cache hit.
  const model = resolveModel(await getUserTtsModel(session.user.id));
  const voice = voiceNameFor(model, resolveSlot(new URL(req.url).searchParams.get("voice")));

  try {
    const key = audioCacheKey(text, voice, model);

    const cached = await getCachedAudio(key);
    if (cached) {
      logger.info("share.tts", { id, bytes: cached.length, cached: true, streamed: false });
      return bufferedAudioResponse(cached, req);
    }

    // Native/iOS client (Range or ?buffered=1) can't play a chunked stream —
    // synthesize the whole clip buffered, cache, serve Range-aware.
    if (wantsBufferedAudio(req)) {
      const audio = await synthesizeSpeech(text, { voice, model });
      await putCachedAudio(key, audio);
      logger.info("share.tts", { id, bytes: audio.length, cached: false, streamed: false, buffered: true });
      return bufferedAudioResponse(audio, req);
    }

    const stream = await streamSpeechFmp4(text, {
      voice,
      model,
      onComplete: async (audio) => {
        await putCachedAudio(key, audio);
        logger.info("share.tts", { id, bytes: audio.length, cached: false, streamed: true });
      },
    });
    return new NextResponse(stream, { status: 200, headers: streamAudioHeaders() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("share.tts_failed", { id, error: message });
    return NextResponse.json({ error: "Text-to-speech failed" }, { status: 500 });
  }
});
