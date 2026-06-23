// @vitest-environment jsdom
// (isInteractiveTarget + installGlobalTapHaptics need a real DOM / PointerEvent.)
import { describe, it, expect, vi, afterEach } from "vitest";
import { haptic, isInteractiveTarget, installGlobalTapHaptics } from "@/lib/haptics";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("haptic", () => {
  it("calls navigator.vibrate with a short pulse per level", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    haptic("soft");
    haptic("medium");
    haptic("hard");
    expect(vibrate).toHaveBeenCalledTimes(3);
    // All very subtle (short ms pulses), distinct per level.
    const pulses = vibrate.mock.calls.map((c) => c[0] as number);
    expect(pulses.every((ms) => ms > 0 && ms <= 20)).toBe(true);
    expect(new Set(pulses).size).toBe(3);
  });

  it("orders intensity soft < medium < hard", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    haptic("soft");
    haptic("medium");
    haptic("hard");
    const [soft, medium, hard] = vibrate.mock.calls.map((c) => c[0] as number);
    expect(soft).toBeLessThan(medium);
    expect(medium).toBeLessThan(hard);
  });

  it("is a no-op when navigator.vibrate is unavailable (e.g. iOS)", () => {
    vi.stubGlobal("navigator", {}); // no vibrate
    expect(() => haptic("hard")).not.toThrow();
  });

  it("never throws if vibrate itself throws", () => {
    vi.stubGlobal("navigator", {
      vibrate: () => {
        throw new Error("blocked");
      },
    });
    expect(() => haptic("soft")).not.toThrow();
  });

  it("requireActive SKIPS the buzz when the page isn't visible+focused (pocket/locked/bg)", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    // Backgrounded / locked.
    vi.stubGlobal("document", { visibilityState: "hidden", hasFocus: () => false });
    haptic("medium", { requireActive: true });
    expect(vibrate).not.toHaveBeenCalled();
    // Visible but another window/tab is focused.
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => false });
    haptic("medium", { requireActive: true });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("requireActive buzzes when the page IS visible+focused", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => true });
    haptic("medium", { requireActive: true });
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("touch haptics (no requireActive) still buzz regardless of focus", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("document", { visibilityState: "hidden", hasFocus: () => false });
    haptic("hard");
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});

describe("isInteractiveTarget", () => {
  const make = (html: string): Element => {
    const host = document.createElement("div");
    host.innerHTML = html;
    return host.firstElementChild as Element;
  };

  it("matches state-changing controls", () => {
    expect(isInteractiveTarget(make("<button>x</button>"))).toBe(true);
    expect(isInteractiveTarget(make('<a href="/x">x</a>'))).toBe(true);
    expect(isInteractiveTarget(make('<div role="button">x</div>'))).toBe(true);
    expect(isInteractiveTarget(make('<div role="menuitem">x</div>'))).toBe(true);
    expect(isInteractiveTarget(make('<div role="switch">x</div>'))).toBe(true);
    expect(isInteractiveTarget(make('<div role="link">x</div>'))).toBe(true);
    expect(isInteractiveTarget(make('<div data-haptic="hard">x</div>'))).toBe(true);
  });

  it("matches when the contact lands on a child of the control (icon/label)", () => {
    const btn = make("<button><span>label</span></button>");
    expect(isInteractiveTarget(btn.querySelector("span"))).toBe(true);
  });

  it("does NOT match inert / non-control targets", () => {
    expect(isInteractiveTarget(make("<div>x</div>"))).toBe(false);
    expect(isInteractiveTarget(make("<p>x</p>"))).toBe(false);
    expect(isInteractiveTarget(make('<input type="text" />'))).toBe(false);
    expect(isInteractiveTarget(make("<textarea></textarea>"))).toBe(false);
    expect(isInteractiveTarget(make("<a>no href</a>"))).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });

  it("skips a disabled button and an aria-disabled / opted-out control", () => {
    expect(isInteractiveTarget(make("<button disabled>x</button>"))).toBe(false);
    expect(isInteractiveTarget(make('<button aria-disabled="true">x</button>'))).toBe(false);
    const wrap = make('<div data-haptic="off"><button>x</button></div>');
    expect(isInteractiveTarget(wrap.querySelector("button"))).toBe(false);
  });
});

describe("installGlobalTapHaptics", () => {
  it("buzzes hard when a tap LANDS (click) on a button, but not on a plain div, and cleans up", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const cleanup = installGlobalTapHaptics();

    const btn = document.createElement("button");
    const div = document.createElement("div");
    document.body.append(btn, div);

    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenLastCalledWith(8); // hard

    div.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(vibrate).toHaveBeenCalledTimes(1); // unchanged — a plain div isn't a control

    cleanup();
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(vibrate).toHaveBeenCalledTimes(1); // listener removed

    btn.remove();
    div.remove();
  });

  it("does NOT buzz on first contact (pointerdown) — only on the landed click", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const cleanup = installGlobalTapHaptics();
    const btn = document.createElement("button");
    document.body.append(btn);

    // A press the user slides off of fires pointerdown but no click — no buzz.
    btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(vibrate).not.toHaveBeenCalled();

    cleanup();
    btn.remove();
  });

  it("ignores secondary mouse buttons (right-click)", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const cleanup = installGlobalTapHaptics();
    const btn = document.createElement("button");
    document.body.append(btn);

    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 2 }));
    expect(vibrate).not.toHaveBeenCalled();

    cleanup();
    btn.remove();
  });
});
