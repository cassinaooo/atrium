import { describe, it, expect } from "vitest";
import { VOICE_OPTIONS, DEFAULT_VOICE, isTtsVoice, resolveVoice } from "@/lib/tts-config";

describe("tts-config voices", () => {
  it("offers exactly the male Charon + female Kore choices (2.5 voice set)", () => {
    expect(VOICE_OPTIONS.map((o) => o.id)).toEqual(["Charon", "Kore"]);
    expect(VOICE_OPTIONS.find((o) => o.gender === "Male")?.id).toBe("Charon");
    expect(VOICE_OPTIONS.find((o) => o.gender === "Female")?.id).toBe("Kore");
  });

  it("defaults to Charon", () => {
    expect(DEFAULT_VOICE).toBe("Charon");
    expect(isTtsVoice(DEFAULT_VOICE)).toBe(true);
  });

  it("isTtsVoice accepts only allowlisted voices", () => {
    expect(isTtsVoice("Charon")).toBe(true);
    expect(isTtsVoice("Kore")).toBe(true);
    expect(isTtsVoice("Orion")).toBe(false); // 3.1 voice — 400s on the 2.5 model
    expect(isTtsVoice("Glow")).toBe(false);
    expect(isTtsVoice("")).toBe(false);
    expect(isTtsVoice(null)).toBe(false);
    expect(isTtsVoice(undefined)).toBe(false);
    expect(isTtsVoice(42)).toBe(false);
  });

  it("resolveVoice passes a valid voice through and falls back to the default otherwise", () => {
    expect(resolveVoice("Kore")).toBe("Kore");
    expect(resolveVoice("Charon")).toBe("Charon");
    expect(resolveVoice("Orion")).toBe(DEFAULT_VOICE); // delisted 3.1 voice → default
    expect(resolveVoice(null)).toBe(DEFAULT_VOICE);
    expect(resolveVoice(undefined)).toBe(DEFAULT_VOICE);
    expect(resolveVoice("bogus")).toBe(DEFAULT_VOICE);
  });
});
