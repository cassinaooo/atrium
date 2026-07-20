import { markdownToSpeakableText } from "./speakable-text";
import { DEFAULT_MODEL, DEFAULT_SLOT, voiceNameFor } from "./tts-config";
import { pcmToFmp4, createFmp4Streamer } from "./fmp4";
import {
  resolveProjectAndToken,
  vertexModelEndpoint,
  resetVertexAuthCache,
} from "./vertex-auth";

// Re-export so server callers (the TTS route) have one import surface. The
// browser editor imports markdownToSpeakableText from "./speakable-text"
// directly to avoid pulling google-auth-library into the client bundle.
export { markdownToSpeakableText };

// The concrete default voiceName (Male slot of the default model) for callers that
// don't pass one. Per-request paths pass the user's resolved (model, voice).
const DEFAULT_VOICE_NAME = voiceNameFor(DEFAULT_MODEL, DEFAULT_SLOT);

// --- Configuration -------------------------------------------------------

// Audio output. The model returns raw PCM; we encode to AAC-LC in a FRAGMENTED
// MP4 (vendored vo-aacenc WASM, see fmp4.ts). This is the one format that
// streams on iOS (ManagedMediaSource) AND Android (MSE) AND plays in a native
// <audio>, and AAC ~64 kbps mono stays well under Vercel's 4.5 MB response cap.

// --- Auth ----------------------------------------------------------------

// Auth/endpoint plumbing lives in vertex-auth.ts (shared with refine.ts).
// Test-only alias kept so existing tests keep their import surface.
export function resetTtsAuthCache(): void {
  resetVertexAuthCache();
}

function vertexEndpoint(project: string, model: string, op: string): string {
  return vertexModelEndpoint(project, model, op);
}

function ttsRequestBody(text: string, voice: string) {
  return {
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  };
}

// --- Synthesis (buffered) ------------------------------------------------

// Optional timing sink — synthesizeSpeech fills these (ms) so the route can log
// a per-stage breakdown: token = auth/token mint, vertex = generateContent
// network round-trip + parse, encode = PCM -> AAC/fMP4.
export interface SynthMarks {
  tokenMs?: number;
  vertexMs?: number;
  encodeMs?: number;
}

export interface SynthesizeOptions {
  voice?: string;
  /** The per-user Vertex model (part of the cache key). Defaults to DEFAULT_MODEL. */
  model?: string;
  marks?: SynthMarks;
}

// Returns a ready-to-play fragmented-MP4 (AAC) Buffer for the given text (one
// buffered Vertex call). Used for native/iOS<17.1 (buffered+Range) serving and
// to warm the cache. The MSE/MMS Play path uses streamSpeechFmp4 instead.
// Throws on auth or API failure.
export async function synthesizeSpeech(
  text: string,
  { voice = DEFAULT_VOICE_NAME, model = DEFAULT_MODEL, marks }: SynthesizeOptions = {}
): Promise<Buffer> {
  const tStart = performance.now();
  const { project, token } = await resolveProjectAndToken();
  const tToken = performance.now();

  const res = await fetch(vertexEndpoint(project, model, "generateContent"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(ttsRequestBody(text, voice)),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Vertex TTS failed: ${res.status} ${res.statusText} ${detail}`.trim());
  }

  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
  };
  const b64 = json.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!b64) {
    throw new Error("Vertex TTS returned no audio data");
  }
  const tVertex = performance.now();

  const fmp4 = await pcmToFmp4(Buffer.from(b64, "base64"));
  if (marks) {
    marks.tokenMs = tToken - tStart;
    marks.vertexMs = tVertex - tToken;
    marks.encodeMs = performance.now() - tVertex;
  }
  return fmp4;
}

// --- Synthesis (streaming) -----------------------------------------------

export interface StreamMarks {
  tokenMs?: number; // auth/token mint (measured before the stream starts)
  ttfaMs?: number; // time-to-first-audio: call start -> first audio chunk
  totalMs?: number; // call start -> last audio fragment
}

export interface StreamOptions {
  voice?: string;
  /** The per-user Vertex model (part of the cache key). Defaults to DEFAULT_MODEL. */
  model?: string;
  marks?: StreamMarks;
  // Awaited after the final fragment, BEFORE the stream closes — the route uses
  // it to write the full audio to the cache within the streaming lifecycle, so
  // the serverless function doesn't freeze before the cache write lands.
  onComplete?: (audio: Buffer) => Promise<void> | void;
  // Raw 24 kHz s16le PCM tap, fired for each chunk as Gemini produces it — the SAME
  // bytes fed to the fMP4 encoder, BEFORE encoding. Phase-2 forced-alignment tees this
  // to the streaming aligner (`/align/stream`). Best-effort and synchronous-cheap: it
  // must never throw or block (a slow/failed tee can't stall the audio the client is
  // playing), so the route hands PCM to a decoupled, droppable sink here.
  onPcm?: (pcm: Buffer) => void;
}

// Streams fragmented-MP4 (AAC) audio as Gemini generates the PCM
// (streamGenerateContent SSE), so MSE/MMS can start playing in ~1s instead of
// waiting for the whole clip. The model produces audio ~3.5x faster than real
// time, so progressive playback never underruns. Incremental PCM chunks are fed
// through one stateful AAC encoder + fragmented-MP4 muxer (createFmp4Streamer),
// which emits init+fragments forward-only.
//
// `await`s auth/token up front so a credential failure rejects here (the route
// turns that into a 500). Failures DURING the stream (Vertex error mid-flight)
// can't change the already-sent status — they surface to the client as a media
// error event instead. Returns the response-body ReadableStream.
export async function streamSpeechFmp4(
  text: string,
  { voice = DEFAULT_VOICE_NAME, model = DEFAULT_MODEL, marks, onComplete, onPcm }: StreamOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  const tStart = performance.now();
  const { project, token } = await resolveProjectAndToken();
  if (marks) marks.tokenMs = performance.now() - tStart;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const res = await fetch(vertexEndpoint(project, model, "streamGenerateContent?alt=sse"), {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(ttsRequestBody(text, voice)),
        });
        if (!res.ok || !res.body) {
          const detail = res.ok ? "" : await res.text().catch(() => "");
          throw new Error(`Vertex TTS stream failed: ${res.status} ${res.statusText} ${detail}`.trim());
        }

        const collected: Uint8Array[] = [];
        const streamer = await createFmp4Streamer((bytes) => {
          if (bytes.length) {
            collected.push(bytes);
            controller.enqueue(bytes);
          }
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sse = "";
        let gotAudio = false;

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          sse += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = sse.indexOf("\n")) >= 0) {
            const line = sse.slice(0, nl);
            sse = sse.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            let evt: { candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] };
            try {
              evt = JSON.parse(line.slice(5).trim());
            } catch {
              continue;
            }
            const data = evt.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
            if (!data) continue;
            if (!gotAudio) {
              gotAudio = true;
              if (marks) marks.ttfaMs = performance.now() - tStart;
            }
            const pcm = Buffer.from(data, "base64");
            // Tee raw PCM to the alignment sink BEFORE encoding. Guarded so a faulty
            // sink can never break the audio stream the client is receiving.
            if (onPcm) {
              try {
                onPcm(pcm);
              } catch {
                /* the tee is best-effort; alignment degrades to the estimate/batch */
              }
            }
            streamer.pushPcm(pcm);
          }
        }
        streamer.finish();

        const full = Buffer.concat(collected);
        if (marks) marks.totalMs = performance.now() - tStart;
        // Cache write is best-effort: a failure must never error the stream the
        // client has already fully received.
        try {
          if (onComplete) await onComplete(full);
        } catch {
          /* swallowed — onComplete (putCachedAudio) already logs its own failures */
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
