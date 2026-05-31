import { GoogleAuth } from "google-auth-library";
import { markdownToSpeakableText } from "./speakable-text";

// Re-export so server callers (the TTS route) have one import surface. The
// browser editor imports markdownToSpeakableText from "./speakable-text"
// directly to avoid pulling google-auth-library into the client bundle.
export { markdownToSpeakableText };

// --- Configuration -------------------------------------------------------

// Gemini 3.1 Flash TTS (preview) — generateContent with an AUDIO modality.
const TTS_MODEL = "gemini-3.1-flash-tts-preview";
const LOCATION = process.env.VERTEX_LOCATION ?? "us-central1";
const FALLBACK_PROJECT = "reader-app-496702";

// The user asked for "Glow", falling back to "Orion" if Glow is unavailable.
// Glow returns a reproducible 500 on the Vertex us-central1 endpoint, so the
// confirmed-working "Orion" is the default. Swap freely — it's one constant.
export const DEFAULT_VOICE = "Orion";

const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

// --- WAV wrapping --------------------------------------------------------

// The model returns RAW PCM (signed 16-bit LE, mono). Browsers can't play raw
// PCM, so we prepend a 44-byte canonical WAV header. No ffmpeg / native deps.
export function pcmToWav(
  pcm: Buffer,
  { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}
): Buffer {
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // audio format = PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

// --- Auth ----------------------------------------------------------------

// Two credential paths:
//  - Deployed (Vercel): GOOGLE_APPLICATION_CREDENTIALS_JSON = the raw
//    service-account JSON key (wired in from Secret Manager via terraform).
//  - Local dev: Application Default Credentials (the VM's `gcloud` identity).
function resolveAuth(): { auth: GoogleAuth; projectFromKey?: string } {
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (raw && raw.trim()) {
    const credentials = JSON.parse(raw);
    return {
      auth: new GoogleAuth({ credentials, scopes: SCOPE }),
      projectFromKey: credentials.project_id,
    };
  }
  return { auth: new GoogleAuth({ scopes: SCOPE }) };
}

async function getAccessToken(auth: GoogleAuth): Promise<string> {
  const client = await auth.getClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Failed to obtain a Google access token for TTS");
  return token;
}

// --- Synthesis -----------------------------------------------------------

export interface SynthesizeOptions {
  voice?: string;
}

// Returns a ready-to-play WAV Buffer for the given text. Throws on auth or
// API failure (the route turns that into a 500). Network call to Vertex —
// always mocked in tests, never exercised in CI.
export async function synthesizeSpeech(
  text: string,
  { voice = DEFAULT_VOICE }: SynthesizeOptions = {}
): Promise<Buffer> {
  const { auth, projectFromKey } = resolveAuth();
  const project =
    process.env.VERTEX_PROJECT_ID ||
    projectFromKey ||
    (await auth.getProjectId().catch(() => undefined)) ||
    FALLBACK_PROJECT;

  const token = await getAccessToken(auth);

  const endpoint =
    `https://${LOCATION}-aiplatform.googleapis.com/v1/projects/${project}` +
    `/locations/${LOCATION}/publishers/google/models/${TTS_MODEL}:generateContent`;

  const requestBody = {
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
      },
    },
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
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

  return pcmToWav(Buffer.from(b64, "base64"));
}
