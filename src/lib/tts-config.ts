// TTS identity constants, split out so lightweight callers (the audio cache key
// + the snippet view page that computes the content-addressed audio URL) can
// import them WITHOUT pulling in google-auth-library / the WASM AAC encoder via tts.ts.

// Gemini 2.5 Flash TTS — the NON-preview model (`gemini-2.5-flash-tts`, verified
// 200 on the Vertex us-central1 endpoint 2026-07-20). Swapped from the preview
// `gemini-3.1-flash-tts-preview` to evaluate it on a preview deploy: a non-preview
// model is the bucket with raisable quota (unblocks aligner scaling) and it's the
// $10/1M audio-token tier (half of 3.1's $20/1M). Part of the audio cache key — a
// model change => new key => full re-synth on demand (self-heals; prod is
// untouched because it still runs the old model => old keys).
export const TTS_MODEL = "gemini-2.5-flash-tts";

// The user-selectable voices. `id` is the Vertex prebuilt voiceName, passed
// straight to speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName; `label` +
// `gender` drive the "Text to speech" section in Settings. The 2.5 models use the
// classic Gemini voice set — Orion/Flare (3.1) return 400 there. Charon/Kore both
// verified to return 200 on gemini-2.5-flash-tts (2026-07-20). Gender labels follow
// Google's documented voice descriptions and are PROVISIONAL pending a real listen
// on the preview (the point of this swap). Voice is part of the audio cache key, so
// each maps to its own cached clips.
export const VOICE_OPTIONS = [
  { id: "Charon", gender: "Male", label: "Charon" },
  { id: "Kore", gender: "Female", label: "Kore" },
] as const;

export type TtsVoice = (typeof VOICE_OPTIONS)[number]["id"]; // "Charon" | "Kore"

// The default for users who never touch the setting. A stored/DB-default voice that
// is no longer in the allowlist (e.g. the old 'Orion') resolves to this via
// resolveVoice() below, so no migration is needed for the preview test. (Also part
// of the cache key, so it busts every cached clip if ever changed.)
export const DEFAULT_VOICE: TtsVoice = "Charon";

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
