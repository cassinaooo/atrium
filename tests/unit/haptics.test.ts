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

  it("requireActive SKIPS the buzz when the page isn't visible+focused (pocket/locked/bg)", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    // Backgrounded / locked.
    vi.stubGlobal("document", { visibilityState: "hidden", hasFocus: () => false });
    haptic("sentence", { requireActive: true });
    expect(vibrate).not.toHaveBeenCalled();
    // Visible but another window/tab is focused.
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => false });
    haptic("sentence", { requireActive: true });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("requireActive buzzes when the page IS visible+focused", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => true });
    haptic("sentence", { requireActive: true });
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("touch haptics (no requireActive) still buzz regardless of focus", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("document", { visibilityState: "hidden", hasFocus: () => false });
    haptic("tap");
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});
