// TTS identity constants, split out so lightweight callers (the audio cache key
// + the snippet view page that computes the content-addressed audio URL) can
// import them WITHOUT pulling in google-auth-library / the WASM AAC encoder via tts.ts.

// Gemini 3.1 Flash TTS (preview). Part of the audio cache key — a model change
// => new key => regenerate.
export const TTS_MODEL = "gemini-3.1-flash-tts-preview";

// The user-selectable voices. `id` is the Vertex prebuilt voiceName, passed
// straight to speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName; `label` +
// `gender` drive the "Text to speech" section in Settings. Both are confirmed to
// return 200 (with distinct audio) on the Vertex us-central1 endpoint — unlike
// "Glow", which 500s there. Voice is part of the audio cache key, so each maps to
// its own cached clips.
export const VOICE_OPTIONS = [
  { id: "Orion", gender: "Male", label: "Orion" },
  { id: "Flare", gender: "Female", label: "Flare" },
] as const;

export type TtsVoice = (typeof VOICE_OPTIONS)[number]["id"]; // "Orion" | "Flare"

// The default for users who never touch the setting (and the DB column default).
// Orion is the historical default + confirmed-working, so keeping it default means
// every pre-existing cached clip stays valid — only users who pick another voice
// generate new audio. (Also part of the cache key, so it busts every cached clip
// if ever changed.)
export const DEFAULT_VOICE: TtsVoice = "Orion";

// Type guard for an untrusted value (a client ?voice param, a DB read, a JSON body).
export function isTtsVoice(value: unknown): value is TtsVoice {
  return typeof value === "string" && VOICE_OPTIONS.some((o) => o.id === value);
}

// Resolve a client-supplied / stored voice to a valid one, falling back to the
// default for anything unknown or absent. The TTS routes trust ONLY the allowlist,
// so a bad ?voice can never reach synthesis or poison the cache namespace.
export function resolveVoice(value: string | null | undefined): TtsVoice {
  return isTtsVoice(value) ? value : DEFAULT_VOICE;
}
