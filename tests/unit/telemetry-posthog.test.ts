// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  trackEvent,
  setAnalyticsClient,
  setSentryClient,
  identifyUser,
  resetUser,
  isProductAnalyticsEvent,
} from "@/lib/telemetry";

// The product-analytics fan-out: trackEvent forwards to Sentry for EVERY event, but
// to PostHog ONLY for the curated allowlist. Runs in jsdom so `window` exists (the
// seam no-ops without a real window). No SDK — a plain mock stands in for PostHog.

function mockAnalytics() {
  return { capture: vi.fn(), identify: vi.fn(), reset: vi.fn() };
}

beforeEach(() => {
  // Clear the module-level singletons + any pending identify between tests.
  resetUser();
  setAnalyticsClient(null);
  setSentryClient(null);
});

describe("trackEvent → PostHog fan-out", () => {
  it("forwards an allowlisted product event with its props", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    trackEvent("link.saved", { titled: true });
    expect(ph.capture).toHaveBeenCalledWith("link.saved", { titled: true });
  });

  it("forwards the new reading-funnel events", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    trackEvent("reader.opened", { source: "overlay" });
    trackEvent("reading.completed", { tracks: 4 });
    expect(ph.capture).toHaveBeenCalledWith("reader.opened", { source: "overlay" });
    expect(ph.capture).toHaveBeenCalledWith("reading.completed", { tracks: 4 });
  });

  it("forwards the listening-engagement events (sample funnel + minutes)", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    trackEvent("sample.opened", { snippet_id: "s-1" });
    trackEvent("sample.listened", { snippet_id: "s-1" });
    trackEvent("reading.engagement", {
      snippet_id: "s-1",
      sample: true,
      listened_ms: 60_000,
      page_visible_ms: 30_000,
      reason: "heartbeat",
    });
    expect(ph.capture).toHaveBeenCalledWith("sample.opened", { snippet_id: "s-1" });
    expect(ph.capture).toHaveBeenCalledWith("sample.listened", { snippet_id: "s-1" });
    expect(ph.capture).toHaveBeenCalledWith(
      "reading.engagement",
      expect.objectContaining({ listened_ms: 60_000, page_visible_ms: 30_000 })
    );
  });

  it("forwards the journey/segment events (listen, engagement milestone, activity)", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    trackEvent("listen.started", { snippet_id: "s-1", sample: false });
    trackEvent("user.engaged", { snippet_id: "s-1", listened_ms: 120_000 });
    trackEvent("content.deleted", { kind: "snippet" });
    trackEvent("content.archived", { kind: "link" });
    trackEvent("content.reordered", { kind: "snippet" });
    trackEvent("settings.changed", { setting: "voice" });
    expect(ph.capture).toHaveBeenCalledWith("listen.started", { snippet_id: "s-1", sample: false });
    expect(ph.capture).toHaveBeenCalledWith("user.engaged", { snippet_id: "s-1", listened_ms: 120_000 });
    expect(ph.capture).toHaveBeenCalledWith("content.deleted", { kind: "snippet" });
    expect(ph.capture).toHaveBeenCalledWith("content.archived", { kind: "link" });
    expect(ph.capture).toHaveBeenCalledWith("content.reordered", { kind: "snippet" });
    expect(ph.capture).toHaveBeenCalledWith("settings.changed", { setting: "voice" });
  });

  it("does NOT forward engineering-diagnostic events (keeps product analytics clean)", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    trackEvent("audio.wedge", { seg: 1 });
    trackEvent("align.hit", { seg: 1 });
    trackEvent("seek.tap", { seg: 1 });
    trackEvent("sr.probe", { t: "announce" });
    trackEvent("scrub.settle", { seg: 1 });
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it("fans out to PostHog even when Sentry is not configured (vendors are independent)", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph); // no setSentryClient → Sentry off
    trackEvent("snippet.played", { tracks: 2, startIndex: 0 });
    expect(ph.capture).toHaveBeenCalledWith("snippet.played", { tracks: 2, startIndex: 0 });
  });

  it("no-ops safely when no analytics client is registered", () => {
    expect(() => trackEvent("share.sent", { itemType: "link" })).not.toThrow();
  });

  it("swallows a throwing capture — telemetry must never break the app", () => {
    const ph = mockAnalytics();
    ph.capture.mockImplementation(() => {
      throw new Error("boom");
    });
    setAnalyticsClient(ph);
    expect(() => trackEvent("link.saved")).not.toThrow();
  });
});

describe("identifyUser / resetUser", () => {
  it("identifies immediately when a client is already registered", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    identifyUser("user-123");
    expect(ph.identify).toHaveBeenCalledWith("user-123");
  });

  it("applies a pending identify the moment the client is registered (races the lazy load)", () => {
    identifyUser("user-abc"); // called BEFORE the SDK finished loading
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    expect(ph.identify).toHaveBeenCalledWith("user-abc");
  });

  it("resets the person on sign-out", () => {
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    resetUser();
    expect(ph.reset).toHaveBeenCalled();
  });

  it("does not re-identify a cleared pending id when a later client registers", () => {
    identifyUser("user-x");
    resetUser(); // clears pending
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    expect(ph.identify).not.toHaveBeenCalled();
  });
});

describe("isProductAnalyticsEvent — the allowlist", () => {
  it("includes the curated product events", () => {
    for (const e of [
      "link.saved",
      "snippet.saved",
      "snippet.played",
      "snippet.refined",
      "reader.opened",
      "reading.completed",
      "sample.opened",
      "sample.listened",
      "reading.engagement",
      "listen.started",
      "user.engaged",
      "content.deleted",
      "content.archived",
      "content.reordered",
      "settings.changed",
      "subscription.demo_ended",
      "subscription.paywall_shown",
      "subscription.checkout_started",
      "share.sent",
      "share.accepted",
      "share.rejected",
      "offline.download.done",
      "install.accepted",
      "notif.settings.saved",
      "app.launched",
      "app.installed",
    ] as const) {
      expect(isProductAnalyticsEvent(e)).toBe(true);
    }
  });

  it("excludes engineering diagnostics + web vitals", () => {
    for (const e of [
      "audio.wedge",
      "audio.play",
      "align.hit",
      "seek.tap",
      "scrub.settle",
      "highlight.scroll",
      "sr.probe",
      "web_vital",
      "app.update_reload",
    ] as const) {
      expect(isProductAnalyticsEvent(e)).toBe(false);
    }
  });
});

// Boot-time buffering — the lazy-loaded Sentry/PostHog clients register AFTER
// registerLifecycle() fires app.launched, so without buffering that funnel-entry
// event is dropped by BOTH vendors (verified missing in prod). trackEvent now
// buffers pre-registration events and each set*Client replays them.
function mockSentry() {
  return { captureException: vi.fn(), addBreadcrumb: vi.fn(), logger: { info: vi.fn() } };
}

describe("boot-time event buffering (fixes the dropped app.launched)", () => {
  it("replays a pre-registration event to Sentry when the client lands", () => {
    setSentryClient(null); // boot: SDK not loaded yet
    trackEvent("app.launched", { standalone: false });
    const s = mockSentry();
    setSentryClient(s);
    expect(s.logger.info).toHaveBeenCalledWith("app.launched", { standalone: false });
    expect(s.addBreadcrumb).toHaveBeenCalled();
  });

  it("replays a pre-registration allowlisted event to PostHog when the client lands", () => {
    setAnalyticsClient(null);
    trackEvent("app.launched"); // allowlisted
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    expect(ph.capture).toHaveBeenCalledWith("app.launched", {});
  });

  it("does NOT replay a diagnostic (non-allowlisted) event to PostHog", () => {
    setAnalyticsClient(null);
    trackEvent("audio.wedge", { seg: 1 }); // buffered for Sentry only
    const ph = mockAnalytics();
    setAnalyticsClient(ph);
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it("clearing the client discards the buffer (no stale replay on the next register)", () => {
    setSentryClient(null);
    trackEvent("app.launched");
    setSentryClient(null); // clear again → drop the buffered event
    const s = mockSentry();
    setSentryClient(s);
    expect(s.logger.info).not.toHaveBeenCalled();
  });
});
