import { GoogleAuth } from "google-auth-library";
import { Mp3Encoder } from "@breezystack/lamejs";
import { markdownToSpeakableText } from "./speakable-text";

// Re-export so server callers (the TTS route) have one import surface. The
// browser editor imports markdownToSpeakableText from "./speakable-text"
// directly to avoid pulling google-auth-library into the client bundle.
export { markdownToSpeakableText };

// --- Configuration -------------------------------------------------------

// Gemini 3.1 Flash TTS (preview) — generateContent with an AUDIO modality.
// Exported so the audio cache key can include it (model change => new key).
export const TTS_MODEL = "gemini-3.1-flash-tts-preview";
const LOCATION = process.env.VERTEX_LOCATION ?? "us-central1";
const FALLBACK_PROJECT = "reader-app-496702";

// The user asked for "Glow", falling back to "Orion" if Glow is unavailable.
// Glow returns a reproducible 500 on the Vertex us-central1 endpoint, so the
// confirmed-working "Orion" is the default. Swap freely — it's one constant.
export const DEFAULT_VOICE = "Orion";

const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

// Audio output. The model returns raw PCM; we encode to MP3 so the response
// fits Vercel's 4.5 MB function-response cap (uncompressed WAV blows past it
// after ~90s of audio). 48 kbps mono ≈ 6 KB/s → ~12 min fits the cap, which
// covers the long-snippet (~1500-word) case. Tune SAMPLE_RATE to the model's
// output; MP3_BITRATE_KBPS trades size for fidelity.
const SAMPLE_RATE = 24000;
const MP3_BITRATE_KBPS = 48;
const MP3_FRAME_SAMPLES = 1152; // samples per MPEG layer III frame

// --- MP3 encoding --------------------------------------------------------

// Encode raw PCM (signed 16-bit LE, mono — what the model returns) to MP3.
// Pure JS (lamejs), no native binaries / ffmpeg.
export function pcmToMp3(pcm: Buffer, { sampleRate = SAMPLE_RATE, bitrateKbps = MP3_BITRATE_KBPS } = {}): Buffer {
  // Copy into a fresh, 2-byte-aligned ArrayBuffer before viewing as Int16:
  // Buffer.from(base64) can return a pooled buffer at an odd byteOffset, which
  // would make `new Int16Array(buf.buffer, buf.byteOffset, …)` throw. All Node
  // / Vercel runtimes are little-endian, matching the PCM's LE byte order.
  const evenLength = pcm.length - (pcm.length % 2);
  const aligned = new Uint8Array(evenLength);
  aligned.set(pcm.subarray(0, evenLength));
  const samples = new Int16Array(aligned.buffer);

  const encoder = new Mp3Encoder(1, sampleRate, bitrateKbps);
  const chunks: Buffer[] = [];
  for (let i = 0; i < samples.length; i += MP3_FRAME_SAMPLES) {
    const frame = encoder.encodeBuffer(samples.subarray(i, i + MP3_FRAME_SAMPLES));
    if (frame.length) chunks.push(Buffer.from(frame));
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(Buffer.from(tail));
  return Buffer.concat(chunks);
}

// --- Auth ----------------------------------------------------------------

// Two credential paths:
//  - Deployed (Vercel): GOOGLE_APPLICATION_CREDENTIALS_JSON = the raw
//    service-account JSON key (wired in from Secret Manager via terraform).
//  - Local dev: Application Default Credentials (the VM's `gcloud` identity).
//
// Memoized at module scope: google-auth-library caches the minted access token
// ON the auth/client instance (auto-refreshing ~5 min before expiry), so reusing
// one GoogleAuth across warm invocations skips a ~100-300ms token mint per call.
// Lazy (not warmed at import) so it never does network I/O at module load. Resets
// on cold start, as you'd expect on serverless.
let cachedAuth: { auth: GoogleAuth; projectFromKey?: string } | undefined;

function resolveAuth(): { auth: GoogleAuth; projectFromKey?: string } {
  if (cachedAuth) return cachedAuth;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw && raw.trim()) {
    const credentials = JSON.parse(raw);
    cachedAuth = {
      auth: new GoogleAuth({ credentials, scopes: SCOPE }),
      projectFromKey: credentials.project_id,
    };
  } else {
    cachedAuth = { auth: new GoogleAuth({ scopes: SCOPE }) };
  }
  return cachedAuth;
}

// Test-only: drop the memoized auth so each case starts clean.
export function resetTtsAuthCache(): void {
  cachedAuth = undefined;
}

async function getAccessToken(auth: GoogleAuth): Promise<string> {
  const client = await auth.getClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Failed to obtain a Google access token for TTS");
  return token;
}

// --- Shared Vertex call building -----------------------------------------

async function resolveProjectAndToken(): Promise<{ project: string; token: string }> {
  const { auth, projectFromKey } = resolveAuth();
  const project =
    process.env.VERTEX_PROJECT_ID ||
    projectFromKey ||
    (await auth.getProjectId().catch(() => undefined)) ||
    FALLBACK_PROJECT;
  const token = await getAccessToken(auth);
  return { project, token };
}

function vertexEndpoint(project: string, op: string): string {
  return (
    `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${project}` +
    `/locations/${LOCATION}/publishers/google/models/${TTS_MODEL}:${op}`
  );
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

// Decode a base64 PCM chunk into a 2-byte-aligned Int16Array (LE, mono). See
// pcmToMp3 for why the copy is required. Returns samples + any trailing odd
// byte to carry into the next chunk (streaming boundaries don't always align).
function pcmChunkToSamples(pcm: Buffer): { samples: Int16Array; leftover: Buffer } {
  const usable = pcm.length - (pcm.length % 2);
  const aligned = new Uint8Array(usable);
  aligned.set(pcm.subarray(0, usable));
  return { samples: new Int16Array(aligned.buffer), leftover: Buffer.from(pcm.subarray(usable)) };
}

// --- Synthesis (buffered) ------------------------------------------------

// Optional timing sink — synthesizeSpeech fills these (ms) so the route can log
// a per-stage breakdown: token = auth/token mint, vertex = generateContent
// network round-trip + parse, encode = synchronous pcmToMp3 (blocks the loop).
export interface SynthMarks {
  tokenMs?: number;
  vertexMs?: number;
  encodeMs?: number;
}

export interface SynthesizeOptions {
  voice?: string;
  marks?: SynthMarks;
}

// Returns a ready-to-play MP3 Buffer for the given text (one buffered Vertex
// call — used for non-streaming callers, e.g. a future prefetch-on-view warmer).
// The Play route uses streamSpeechMp3 instead. Throws on auth or API failure.
export async function synthesizeSpeech(
  text: string,
  { voice = DEFAULT_VOICE, marks }: SynthesizeOptions = {}
): Promise<Buffer> {
  const tStart = performance.now();
  const { project, token } = await resolveProjectAndToken();
  const tToken = performance.now();

  const res = await fetch(vertexEndpoint(project, "generateContent"), {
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

  const mp3 = pcmToMp3(Buffer.from(b64, "base64"));
  if (marks) {
    marks.tokenMs = tToken - tStart;
    marks.vertexMs = tVertex - tToken;
    marks.encodeMs = performance.now() - tVertex;
  }
  return mp3;
}

// --- Synthesis (streaming) -----------------------------------------------

export interface StreamMarks {
  tokenMs?: number; // auth/token mint (measured before the stream starts)
  ttfaMs?: number; // time-to-first-audio: call start -> first audio chunk
  totalMs?: number; // call start -> last MP3 frame
}

export interface StreamOptions {
  voice?: string;
  marks?: StreamMarks;
  // Awaited after the final MP3 frame, BEFORE the stream closes — the route uses
  // it to write the full audio to the cache within the streaming lifecycle, so
  // the serverless function doesn't freeze before the cache write lands.
  onComplete?: (mp3: Buffer) => Promise<void> | void;
}

// Streams MP3 audio as Gemini generates it (streamGenerateContent SSE), so the
// browser can start playing in ~1s instead of waiting for the whole clip. The
// model produces audio ~3.5x faster than real time, so progressive playback
// never underruns. A single stateful lamejs encoder turns the incremental PCM
// chunks into one continuous, valid MP3 stream.
//
// `await`s auth/token up front so a credential failure rejects here (the route
// turns that into a 500). Failures DURING the stream (Vertex error mid-flight)
// can't change the already-sent status — they surface to the client as an
// <audio> error event instead. Returns the response-body ReadableStream.
export async function streamSpeechMp3(
  text: string,
  { voice = DEFAULT_VOICE, marks, onComplete }: StreamOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  const tStart = performance.now();
  const { project, token } = await resolveProjectAndToken();
  if (marks) marks.tokenMs = performance.now() - tStart;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const res = await fetch(vertexEndpoint(project, "streamGenerateContent?alt=sse"), {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(ttsRequestBody(text, voice)),
        });
        if (!res.ok || !res.body) {
          const detail = res.ok ? "" : await res.text().catch(() => "");
          throw new Error(`Vertex TTS stream failed: ${res.status} ${res.statusText} ${detail}`.trim());
        }

        const encoder = new Mp3Encoder(1, SAMPLE_RATE, MP3_BITRATE_KBPS);
        const collected: Buffer[] = [];
        const push = (bytes: Uint8Array) => {
          if (bytes.length) {
            const b = Buffer.from(bytes);
            collected.push(b);
            controller.enqueue(b);
          }
        };

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sse = "";
        let leftover: Buffer = Buffer.alloc(0); // carry odd trailing byte across chunks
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
            const { samples, leftover: next } = pcmChunkToSamples(Buffer.concat([leftover, Buffer.from(data, "base64")]));
            leftover = next;
            push(encoder.encodeBuffer(samples));
          }
        }
        push(encoder.flush());

        const full = Buffer.concat(collected);
        if (marks) marks.totalMs = performance.now() - tStart;
        // Cache write is best-effort: a failure must never error the stream the
        // client has already fully received.
        try {
          if (onComplete) await onComplete(full);
        } catch {
          /* swallowed — onComplete (putCachedMp3) already logs its own failures */
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
