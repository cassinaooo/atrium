import { createHash } from "crypto";
import { createServiceClient } from "./supabase";
import { logger } from "./logger";
import { markdownToSpeakableText } from "./speakable-text";
import { readingMarkdown } from "./reading-markdown";
import { DEFAULT_MODEL, DEFAULT_SLOT, voiceNameFor } from "./tts-config";
import { isValidFmp4 } from "./fmp4-validate";

// Content-addressed cache for generated TTS audio, backed by a private Supabase
// Storage bucket. The object path is a hash of everything that determines the
// audio, so a cache hit means "we already rendered exactly this" and we can
// skip the (slow, paid) Gemini call. See the bucket migration for rationale.

const BUCKET = "snippet-audio";

// Same model + voice + spoken text => same key. Change any input (e.g. edit the
// snippet, or swap the default voice) => new key => regenerate.
const AUDIO_FORMAT = "fmp4-aac-v1";

export function audioCacheKey(text: string, voice: string, model: string): string {
  return createHash("sha256").update(`${model} ${voice} ${AUDIO_FORMAT} ${text}`).digest("hex");
}

// The exact text the TTS route will speak for a snippet: the hand-tuned
// speech_text override if present, else derived from the ACTIVELY-READ markdown
// (the LLM refinement when one exists, else the original body — see
// reading-markdown.ts). Shared so the route and the view page agree (the page
// uses it to build the cache URL). Accepting a refinement therefore changes the
// cache key (fresh TTS for the refined text); reverting restores the original
// key, so the original audio is still a cache hit.
export function spokenTextForSnippet(snippet: {
  speech_text: string | null;
  body_markdown: string;
  refined_markdown?: string | null;
}): string {
  return snippet.speech_text && snippet.speech_text.trim()
    ? snippet.speech_text
    : markdownToSpeakableText(readingMarkdown(snippet));
}

// Content-addressed version token for a snippet's audio. The view page puts this
// in the TTS URL (?v=…) so the browser can cache the audio `immutable`; editing
// or refining the snippet changes the spoken text => new token => new URL =>
// cache bust. It hashes with a FIXED default model+voice salt — it is only a
// TEXT-version token; per-voice busting rides the separate ?voice=<slot> param,
// and the model is a per-user-session constant (a rare admin model change wants a
// one-time hard reload, same class as the client-freshness note).
export function audioVersionForSnippet(snippet: {
  speech_text: string | null;
  body_markdown: string;
  refined_markdown?: string | null;
}): string {
  return audioCacheKey(spokenTextForSnippet(snippet), voiceNameFor(DEFAULT_MODEL, DEFAULT_SLOT), DEFAULT_MODEL);
}

// Returns the cached fMP4 (AAC) bytes, or null on a miss (or any storage error — a
// cache problem must never block synthesis).
export async function getCachedAudio(key: string): Promise<Buffer | null> {
  try {
    const db = createServiceClient();
    const { data, error } = await db.storage.from(BUCKET).download(`${key}.m4a`);
    if (error || !data) return null;
    const buf = Buffer.from(await data.arrayBuffer());
    // Reject a POISON object (no moov / too small — "moov atom not found"): treat it as a
    // MISS so the caller re-synthesizes and the upsert OVERWRITES the broken object (heal).
    if (!isValidFmp4(buf)) {
      logger.warn("audio_cache.poison_evicted", { key, bytes: buf.length });
      return null;
    }
    return buf;
  } catch (err) {
    logger.warn("audio_cache.get_failed", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

// Best-effort store. Upsert so concurrent first-generations don't error.
export async function putCachedAudio(key: string, audio: Buffer): Promise<void> {
  // Never cache a broken (no-moov) clip — that is exactly how a content-addressed POISON
  // object is born (a truncated/dropped synth). Skip it; the next read misses + re-synths.
  if (!isValidFmp4(audio)) {
    logger.warn("audio_cache.put_rejected_invalid", { key, bytes: audio?.length ?? 0 });
    return;
  }
  try {
    const db = createServiceClient();
    const { error } = await db.storage.from(BUCKET).upload(`${key}.m4a`, audio, {
      contentType: "audio/mp4",
      upsert: true,
    });
    if (error) logger.warn("audio_cache.put_failed", { error: error.message });
  } catch (err) {
    logger.warn("audio_cache.put_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}
