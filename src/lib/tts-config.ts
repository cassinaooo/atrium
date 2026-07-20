// TTS identity constants, split out so lightweight callers (the audio cache key
// + the snippet view page that computes the content-addressed audio URL) can
// import them WITHOUT pulling in google-auth-library / the WASM AAC encoder via tts.ts.

// ─────────────────────────────────────────────────────────────────────────────
// MODEL (server-authoritative, per-user, NOT customer-exposed). General users run
// the GA `gemini-2.5-pro-tts`; a couple of internal accounts are pinned to the
// higher-quality preview `gemini-3.1-flash-tts-preview` (see users.tts_model). The
// model is part of the audio/alignment cache key, so each model caches separately.
//
// Each model has its own Male/Female voice pair — the 2.5 models reject the 3.1
// voiceNames (Orion/Flare → 400) and vice-versa, so the concrete voiceName is
// DERIVED from (model, slot). The user stores only a model-independent slot
// ('male'/'female'), so their choice survives a model swap.
// ─────────────────────────────────────────────────────────────────────────────
export const TTS_MODELS = {
  "gemini-2.5-pro-tts": { male: "Iapetus", female: "Kore" },
  "gemini-3.1-flash-tts-preview": { male: "Orion", female: "Flare" },
} as const;

export type TtsModel = keyof typeof TTS_MODELS;

/** The model every user gets unless an internal account is pinned otherwise. */
export const DEFAULT_MODEL: TtsModel = "gemini-2.5-pro-tts";

/** Back-compat alias: callers that just need the default model (e.g. the whole-snippet
 *  default cache key) keep importing TTS_MODEL. Per-request paths resolve the USER's
 *  model instead (resolveModel), since it's part of the cache key. */
export const TTS_MODEL = DEFAULT_MODEL;

export function isTtsModel(value: unknown): value is TtsModel {
  return typeof value === "string" && value in TTS_MODELS;
}

/** Resolve a stored/untrusted model to a valid one, falling back to the default. */
export function resolveModel(value: string | null | undefined): TtsModel {
  return isTtsModel(value) ? value : DEFAULT_MODEL;
}

// ─────────────────────────────────────────────────────────────────────────────
// VOICE SLOT ('male' | 'female') — what the user actually picks/stores. The label
// + slot drive the "Text to speech" section in Settings (the concrete voiceName is
// hidden from customers). Voice is part of the audio cache key, so each slot maps to
// its own cached clips (per model).
// ─────────────────────────────────────────────────────────────────────────────
export type VoiceSlot = "male" | "female";

export const VOICE_SLOTS: { slot: VoiceSlot; label: string }[] = [
  { slot: "male", label: "Male" },
  { slot: "female", label: "Female" },
];

/** The default slot for users who never touch the setting (and the DB column default). */
export const DEFAULT_SLOT: VoiceSlot = "male";

export function isVoiceSlot(value: unknown): value is VoiceSlot {
  return value === "male" || value === "female";
}

// Legacy compatibility: before the slot migration, tts_voice held a concrete
// voiceName (Orion/Flare on 3.1). We do NOT rewrite those rows (keeps the migration
// a pure expand — see the migration comment); instead we map a legacy FEMALE voice
// to the female slot on read. Everything else (incl. 'Orion') falls to the default
// (male). Derived from the model table so it covers every model's female voice.
const LEGACY_FEMALE_VOICES: ReadonlySet<string> = new Set(
  Object.values(TTS_MODELS).map((pair) => pair.female),
);

/** Resolve a stored/client-supplied value to a valid slot: an actual slot passes
 *  through; a legacy female voiceName ('Flare'/'Kore') maps to 'female'; anything
 *  else (incl. the legacy 'Orion') falls back to the default slot. */
export function resolveSlot(value: string | null | undefined): VoiceSlot {
  if (isVoiceSlot(value)) return value;
  if (typeof value === "string" && LEGACY_FEMALE_VOICES.has(value)) return "female";
  return DEFAULT_SLOT;
}

/** The concrete Vertex prebuilt voiceName for a (model, slot) pair — what actually
 *  rides speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName + the cache key.
 *  Untrusted inputs are resolved to valid values first, so this never returns undefined. */
export function voiceNameFor(
  model: string | null | undefined,
  slot: string | null | undefined,
): string {
  return TTS_MODELS[resolveModel(model)][resolveSlot(slot)];
}
