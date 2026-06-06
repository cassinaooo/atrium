import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The telemetry seam is the ONLY module app code imports for instrumentation —
// it wraps ONE vendor (Sentry: errors via captureException, breadcrumbs via
// addBreadcrumb, product events + vitals via Structured Logs / logger.info)
// behind a typed surface so call sites never touch the SDK directly and PII
// scrubbing happens in exactly one place. These tests mock Sentry and assert the
// seam dispatches scrubbed payloads and no-ops when there's no window (SSR /
// unconfigured), which is what keeps it safe to import anywhere.

// Hoisted so the (hoisted) vi.mock factory below can reference them.
const { loggerInfo, addBreadcrumb, captureException } = vi.hoisted(() => ({
  loggerInfo: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  addBreadcrumb,
  captureException,
  logger: { info: loggerInfo },
  init: vi.fn(),
}));

import {
  scrub,
  trackEvent,
  captureError,
  breadcrumb,
  reportVital,
  captureRequestFailure,
} from "@/lib/telemetry";

beforeEach(() => {
  vi.clearAllMocks();
  // The seam is gated on `window` so importing it server-side is a no-op. A bare
  // object is enough — it never touches window members.
  vi.stubGlobal("window", {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scrub", () => {
  it("drops keys that look like user content / PII", () => {
    expect(
      scrub({ count: 3, url: "https://secret", body: "text", title: "My Note", email: "a@b.c", ok: true })
    ).toEqual({ count: 3, ok: true });
  });

  it("drops non-primitive and nullish values", () => {
    expect(scrub({ a: 1, b: null, c: undefined, d: { x: 1 } as never, e: [1] as never })).toEqual({ a: 1 });
  });

  it("returns an empty object for no input", () => {
    expect(scrub()).toEqual({});
  });
});

describe("trackEvent", () => {
  it("sends a scrubbed product event as a Sentry log + a breadcrumb", () => {
    trackEvent("link.saved", { count: 1, url: "https://private.example/article" });
    expect(loggerInfo).toHaveBeenCalledWith("link.saved", { count: 1 });
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: "event", message: "link.saved", data: { count: 1 } })
    );
  });

  it("no-ops without a window (SSR / unconfigured)", () => {
    vi.unstubAllGlobals();
    trackEvent("snippet.saved");
    expect(loggerInfo).not.toHaveBeenCalled();
    expect(addBreadcrumb).not.toHaveBeenCalled();
  });
});

describe("captureError", () => {
  it("reports the error to Sentry with scrubbed extra context", () => {
    const err = new Error("MSE underrun");
    captureError(err, { strategy: "gapless", clipIndex: 4, url: "https://leak" });
    expect(captureException).toHaveBeenCalledWith(err, { extra: { strategy: "gapless", clipIndex: 4 } });
  });

  it("no-ops without a window", () => {
    vi.unstubAllGlobals();
    captureError(new Error("x"));
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe("captureRequestFailure", () => {
  it("attaches the request line, status, and RAW bodies/url — the deliberate PII exception", () => {
    const err = new Error("HTTP 500 POST /api/items/link");
    captureRequestFailure(err, {
      requestId: "rid",
      method: "POST",
      url: "https://app/api/shares/recipient?email=a@b.c", // full url incl. query, kept on purpose
      status: 500,
      requestBody: '{"url":"https://secret"}',
      responseBody: '{"error":"x"}',
    });
    expect(captureException).toHaveBeenCalledWith(
      err,
      expect.objectContaining({
        tags: { request_failed: "true", request_id: "rid" },
        extra: expect.objectContaining({
          requestId: "rid",
          method: "POST",
          url: "https://app/api/shares/recipient?email=a@b.c",
          status: 500,
          requestBody: '{"url":"https://secret"}', // NOT scrubbed — unlike captureError
          responseBody: '{"error":"x"}',
        }),
      })
    );
  });

  it("caps very large bodies", () => {
    const big = "x".repeat(5000);
    captureRequestFailure(new Error("e"), {
      requestId: "r",
      method: "POST",
      url: "/api/x",
      status: 500,
      requestBody: big,
    });
    const opts = captureException.mock.calls[0][1] as { extra: { requestBody: string } };
    expect(opts.extra.requestBody.length).toBeLessThan(5000);
    expect(opts.extra.requestBody).toContain("more)");
  });

  it("no-ops without a window (SSR / unconfigured)", () => {
    vi.unstubAllGlobals();
    captureRequestFailure(new Error("e"), { requestId: "r", method: "GET", url: "/x", status: null });
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe("breadcrumb", () => {
  it("adds a Sentry breadcrumb with the given category and scrubbed data", () => {
    breadcrumb("audio", "play", { groupId: "g1", body: "leak" });
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: "audio", message: "play", data: { groupId: "g1" } })
    );
  });
});

describe("reportVital", () => {
  it("rounds the value and forwards metric name + rating as a log + breadcrumb", () => {
    reportVital({ name: "LCP", value: 1234.7, rating: "good", id: "v-1" });
    expect(loggerInfo).toHaveBeenCalledWith("web_vital", { metric: "LCP", value: 1235, rating: "good" });
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: "web-vital", message: "LCP", data: { metric: "LCP", value: 1235, rating: "good" } })
    );
  });
});
