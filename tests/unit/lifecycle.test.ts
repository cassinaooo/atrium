import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// App lifecycle + connectivity instrumentation. These are the events that give
// the device-only backgrounding/disconnection bugs their context: foreground/
// background, the Page Lifecycle freeze/resume the OS fires on a backgrounded
// page (the literal trigger behind the gapless-audio drop), and online/offline
// transitions. We drive it with fake window/document EventTargets and assert it
// emits the right telemetry — no browser needed.
const { trackEvent, breadcrumb } = vi.hoisted(() => ({
  trackEvent: vi.fn(),
  breadcrumb: vi.fn(),
}));
vi.mock("@/lib/telemetry", () => ({ trackEvent, breadcrumb }));

import { registerLifecycle } from "@/lib/lifecycle";

let win: EventTarget;
let doc: EventTarget;

beforeEach(() => {
  vi.clearAllMocks();
  win = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
    navigator: { onLine: true, standalone: false },
  });
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("registerLifecycle", () => {
  it("emits app.launched once with standalone + connectivity context", () => {
    registerLifecycle();
    expect(trackEvent).toHaveBeenCalledWith(
      "app.launched",
      expect.objectContaining({ standalone: false, online: true })
    );
  });

  it("breadcrumbs visibility changes", () => {
    registerLifecycle();
    (doc as unknown as Record<string, unknown>).visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(breadcrumb).toHaveBeenCalledWith("lifecycle", "visibility", { state: "hidden" });
  });

  it("breadcrumbs the Page Lifecycle freeze/resume (the audio-drop trigger)", () => {
    registerLifecycle();
    doc.dispatchEvent(new Event("freeze"));
    doc.dispatchEvent(new Event("resume"));
    expect(breadcrumb).toHaveBeenCalledWith("lifecycle", "freeze");
    expect(breadcrumb).toHaveBeenCalledWith("lifecycle", "resume");
  });

  it("breadcrumbs bfcache pagehide/pageshow with the persisted flag", () => {
    registerLifecycle();
    win.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    expect(breadcrumb).toHaveBeenCalledWith("lifecycle", "pagehide", { persisted: true });
    expect(breadcrumb).toHaveBeenCalledWith("lifecycle", "pageshow", { persisted: false });
  });

  it("tracks online/offline transitions as events (to size the offline problem)", () => {
    registerLifecycle();
    win.dispatchEvent(new Event("offline"));
    win.dispatchEvent(new Event("online"));
    expect(trackEvent).toHaveBeenCalledWith("app.offline");
    expect(trackEvent).toHaveBeenCalledWith("app.online");
  });

  it("tracks PWA install", () => {
    registerLifecycle();
    win.dispatchEvent(new Event("appinstalled"));
    expect(trackEvent).toHaveBeenCalledWith("app.installed", expect.any(Object));
  });

  it("no-ops without a DOM (SSR)", () => {
    vi.unstubAllGlobals();
    registerLifecycle();
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
