import { describe, it, expect } from "vitest";
import { VOICE_OPTIONS, DEFAULT_VOICE, isTtsVoice, resolveVoice } from "@/lib/tts-config";

describe("tts-config voices", () => {
  it("offers exactly the male Orion + female Flare choices", () => {
    expect(VOICE_OPTIONS.map((o) => o.id)).toEqual(["Orion", "Flare"]);
    expect(VOICE_OPTIONS.find((o) => o.gender === "Male")?.id).toBe("Orion");
    expect(VOICE_OPTIONS.find((o) => o.gender === "Female")?.id).toBe("Flare");
  });

  it("defaults to Orion (the confirmed-working historical default)", () => {
    expect(DEFAULT_VOICE).toBe("Orion");
    expect(isTtsVoice(DEFAULT_VOICE)).toBe(true);
  });

  it("isTtsVoice accepts only allowlisted voices", () => {
    expect(isTtsVoice("Orion")).toBe(true);
    expect(isTtsVoice("Flare")).toBe(true);
    expect(isTtsVoice("Glow")).toBe(false); // 500s on Vertex — never offered
    expect(isTtsVoice("")).toBe(false);
    expect(isTtsVoice(null)).toBe(false);
    expect(isTtsVoice(undefined)).toBe(false);
    expect(isTtsVoice(42)).toBe(false);
  });

  it("resolveVoice passes a valid voice through and falls back to the default otherwise", () => {
    expect(resolveVoice("Flare")).toBe("Flare");
    expect(resolveVoice("Orion")).toBe("Orion");
    expect(resolveVoice(null)).toBe(DEFAULT_VOICE);
    expect(resolveVoice(undefined)).toBe(DEFAULT_VOICE);
    expect(resolveVoice("bogus")).toBe(DEFAULT_VOICE);
  });
});
