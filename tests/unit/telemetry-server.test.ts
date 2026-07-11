import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { PostHog } from "posthog-node";
import { captureServer, __resetServerAnalyticsForTest } from "@/lib/telemetry-server";

// The server-side (posthog-node) seam for SERVER-authoritative events. Mock the SDK
// so we assert the wiring (capture shape + flush) without any network. vi.hoisted so
// the mocked instance methods exist when the (hoisted) vi.mock factory runs; a normal
// function (not an arrow) so `new PostHog(...)` constructs.
const { capture, flush } = vi.hoisted(() => ({
  capture: vi.fn(),
  flush: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("posthog-node", () => ({
  PostHog: vi.fn(function MockPostHog() {
    return { capture, flush };
  }),
}));

const KEY = "NEXT_PUBLIC_POSTHOG_KEY";

beforeEach(() => {
  vi.clearAllMocks();
  __resetServerAnalyticsForTest();
  delete process.env[KEY];
  delete process.env.POSTHOG_KEY;
  delete process.env.POSTHOG_DISABLED;
});

afterEach(() => {
  delete process.env[KEY];
  delete process.env.POSTHOG_DISABLED;
});

describe("captureServer", () => {
  it("no-ops (never constructs a client) when no token is configured", async () => {
    await captureServer("user-1", "share.received", { itemType: "link" });
    expect(PostHog).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it("no-ops when POSTHOG_DISABLED=1 even with a token", async () => {
    process.env[KEY] = "phc_abc";
    process.env.POSTHOG_DISABLED = "1";
    await captureServer("user-1", "share.received", { itemType: "link" });
    expect(PostHog).not.toHaveBeenCalled();
  });

  it("no-ops when the distinctId is empty", async () => {
    process.env[KEY] = "phc_abc";
    await captureServer("", "share.received", { itemType: "link" });
    expect(capture).not.toHaveBeenCalled();
  });

  it("captures with distinctId + source=server, then flushes before returning", async () => {
    process.env[KEY] = "phc_abc";
    await captureServer("user-1", "push.sent", { itemType: "snippet", delivered: 2, failed: 0 });
    expect(capture).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: "push.sent",
      properties: { itemType: "snippet", delivered: 2, failed: 0, source: "server" },
    });
    expect(flush).toHaveBeenCalled();
  });

  it("never throws when capture blows up (best-effort — must not fail the request)", async () => {
    process.env[KEY] = "phc_abc";
    capture.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await expect(captureServer("user-1", "share.received")).resolves.toBeUndefined();
  });
});
