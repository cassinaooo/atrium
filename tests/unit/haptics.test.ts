import { describe, it, expect, vi, afterEach } from "vitest";
import { haptic } from "@/lib/haptics";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("haptic", () => {
  it("calls navigator.vibrate with a short pulse per kind", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    haptic("tap");
    haptic("snap");
    haptic("sentence");
    expect(vibrate).toHaveBeenCalledTimes(3);
    // All very subtle (short ms pulses), distinct per kind.
    const pulses = vibrate.mock.calls.map((c) => c[0] as number);
    expect(pulses.every((ms) => ms > 0 && ms <= 20)).toBe(true);
    expect(new Set(pulses).size).toBe(3);
  });

  it("is a no-op when navigator.vibrate is unavailable (e.g. iOS)", () => {
    vi.stubGlobal("navigator", {}); // no vibrate
    expect(() => haptic("tap")).not.toThrow();
  });

  it("never throws if vibrate itself throws", () => {
    vi.stubGlobal("navigator", {
      vibrate: () => {
        throw new Error("blocked");
      },
    });
    expect(() => haptic("snap")).not.toThrow();
  });
});
