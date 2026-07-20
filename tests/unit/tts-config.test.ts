import { describe, it, expect } from "vitest";
import {
  TTS_MODELS,
  DEFAULT_MODEL,
  resolveModel,
  isTtsModel,
  VOICE_SLOTS,
  DEFAULT_SLOT,
  isVoiceSlot,
  resolveSlot,
  voiceNameFor,
} from "@/lib/tts-config";

describe("tts-config models", () => {
  it("offers exactly 2.5-pro (GA default) + 3.1-flash (pinned) with Male/Female pairs", () => {
    expect(Object.keys(TTS_MODELS)).toEqual(["gemini-2.5-pro-tts", "gemini-3.1-flash-tts-preview"]);
    expect(TTS_MODELS["gemini-2.5-pro-tts"]).toEqual({ male: "Iapetus", female: "Kore" });
    expect(TTS_MODELS["gemini-3.1-flash-tts-preview"]).toEqual({ male: "Orion", female: "Flare" });
  });

  it("defaults to the GA 2.5-pro model", () => {
    expect(DEFAULT_MODEL).toBe("gemini-2.5-pro-tts");
    expect(isTtsModel(DEFAULT_MODEL)).toBe(true);
  });

  it("resolveModel passes an allowlisted model through, else falls back to the default", () => {
    expect(resolveModel("gemini-3.1-flash-tts-preview")).toBe("gemini-3.1-flash-tts-preview");
    expect(resolveModel("gemini-2.5-flash-tts")).toBe(DEFAULT_MODEL); // not pinned → default
    expect(resolveModel(null)).toBe(DEFAULT_MODEL);
    expect(resolveModel("bogus")).toBe(DEFAULT_MODEL);
  });
});

describe("tts-config voice slots", () => {
  it("offers exactly the male + female slots", () => {
    expect(VOICE_SLOTS.map((o) => o.slot)).toEqual(["male", "female"]);
    expect(VOICE_SLOTS.find((o) => o.slot === "male")?.label).toBe("Male");
    expect(VOICE_SLOTS.find((o) => o.slot === "female")?.label).toBe("Female");
  });

  it("defaults to the male slot", () => {
    expect(DEFAULT_SLOT).toBe("male");
    expect(isVoiceSlot(DEFAULT_SLOT)).toBe(true);
  });

  it("isVoiceSlot accepts only 'male'/'female'", () => {
    expect(isVoiceSlot("male")).toBe(true);
    expect(isVoiceSlot("female")).toBe(true);
    expect(isVoiceSlot("Orion")).toBe(false); // a voiceName is not a slot
    expect(isVoiceSlot("")).toBe(false);
    expect(isVoiceSlot(null)).toBe(false);
    expect(isVoiceSlot(42)).toBe(false);
  });

  it("resolveSlot: slot passes through; legacy female voiceName → female; else default", () => {
    expect(resolveSlot("female")).toBe("female");
    expect(resolveSlot("male")).toBe("male");
    // Legacy voiceNames (pre-slot migration, not rewritten) resolve on read:
    expect(resolveSlot("Flare")).toBe("female"); // legacy 3.1 female
    expect(resolveSlot("Kore")).toBe("female"); // 2.5 female
    expect(resolveSlot("Orion")).toBe(DEFAULT_SLOT); // legacy male → default (male)
    expect(resolveSlot("Iapetus")).toBe(DEFAULT_SLOT); // male voice → default (male)
    expect(resolveSlot(null)).toBe(DEFAULT_SLOT);
    expect(resolveSlot("bogus")).toBe(DEFAULT_SLOT);
  });
});

describe("voiceNameFor (model, slot) → concrete Vertex voiceName", () => {
  it("maps each (model, slot) to its verified voiceName", () => {
    expect(voiceNameFor("gemini-2.5-pro-tts", "male")).toBe("Iapetus");
    expect(voiceNameFor("gemini-2.5-pro-tts", "female")).toBe("Kore");
    expect(voiceNameFor("gemini-3.1-flash-tts-preview", "male")).toBe("Orion");
    expect(voiceNameFor("gemini-3.1-flash-tts-preview", "female")).toBe("Flare");
  });

  it("resolves untrusted inputs before mapping (never returns undefined)", () => {
    expect(voiceNameFor("bogus", "bogus")).toBe("Iapetus"); // default model + default slot
    expect(voiceNameFor(null, null)).toBe("Iapetus");
    expect(voiceNameFor("gemini-3.1-flash-tts-preview", "bogus")).toBe("Orion"); // default slot
  });
});
