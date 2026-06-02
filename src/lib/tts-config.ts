// TTS identity constants, split out so lightweight callers (the audio cache key
// + the snippet view page that computes the content-addressed audio URL) can
// import them WITHOUT pulling in google-auth-library / the WASM AAC encoder via tts.ts.

// Gemini 3.1 Flash TTS (preview). Part of the audio cache key — a model change
// => new key => regenerate.
export const TTS_MODEL = "gemini-3.1-flash-tts-preview";

// The user asked for "Glow", falling back to "Orion" if Glow is unavailable.
// Glow returns a reproducible 500 on the Vertex us-central1 endpoint, so the
// confirmed-working "Orion" is the default. Swap freely — it's one constant.
// (Also part of the cache key, so swapping it busts every cached clip.)
export const DEFAULT_VOICE = "Orion";
