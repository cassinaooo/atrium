import { GoogleAuth } from "google-auth-library";
import { markdownToSpeakableText } from "./speakable-text";
import { TTS_MODEL, DEFAULT_VOICE } from "./tts-config";
import { pcmToFmp4, createFmp4Streamer, FMP4_MIME } from "./fmp4";

// Re-export so server callers (the TTS route) have one import surface. The
// browser editor imports markdownToSpeakableText from "./speakable-text"
// directly to avoid pulling google-auth-library into the client bundle.
export { markdownToSpeakableText };
// Re-export the config constants so existing importers (route) need no change.
export { TTS_MODEL, DEFAULT_VOICE };
export { FMP4_MIME };

// --- Configuration -------------------------------------------------------

const LOCATION = process.env.VERTEX_LOCATION ?? "us-central1";
const FALLBACK_PROJECT = "reader-app-496702";

const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

// Audio output. The model returns raw PCM; we encode to AAC-LC in a FRAGMENTED
// MP4 (vendored vo-aacenc WASM, see fmp4.ts). This is the one format that
// streams on iOS (ManagedMediaSource) AND Android (MSE) AND plays in a native
// <audio>, and AAC ~64 kbps mono stays well under Vercel's 4.5 MB response cap.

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
  marks?: SynthMarks;
}

// Returns a ready-to-play fragmented-MP4 (AAC) Buffer for the given text (one
// buffered Vertex call). Used for native/iOS<17.1 (buffered+Range) serving and
// to warm the cache. The MSE/MMS Play path uses streamSpeechFmp4 instead.
// Throws on auth or API failure.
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
  totalMs?: number; // call start -> last MP3 frame
}

export interface StreamOptions {
  voice?: string;
  marks?: StreamMarks;
  // Awaited after the final fragment, BEFORE the stream closes — the route uses
  // it to write the full audio to the cache within the streaming lifecycle, so
  // the serverless function doesn't freeze before the cache write lands.
  onComplete?: (audio: Buffer) => Promise<void> | void;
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
            streamer.pushPcm(Buffer.from(data, "base64"));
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
