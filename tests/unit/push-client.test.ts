import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the two seams push-client depends on so we can assert telemetry + that no
// network call slips through. push-platform (the pure validator) stays REAL — it
// is what distinguishes a good key from the placeholder that broke prod.
const { apiFetchMock, breadcrumbMock, captureErrorMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  breadcrumbMock: vi.fn(),
  captureErrorMock: vi.fn(),
}));
vi.mock("@/lib/api-fetch", () => ({ apiFetch: apiFetchMock }));
vi.mock("@/lib/telemetry", () => ({
  breadcrumb: breadcrumbMock,
  captureError: captureErrorMock,
}));

import { subscribeForPush } from "@/lib/push-client";

const VALID_KEY =
  "BE9HhsYS3tAHtbcr72fyO8CM6zES-J-ssPRTj-Uqm2DrqrNEEsSwub5Hh257sriMGj6gnOr5mkx-p0hQX7ZArJc";

// A fake browser PushSubscription the SW registration hands back.
const FAKE_SUB = {
  endpoint: "https://push.example/abc",
  toJSON: () => ({
    endpoint: "https://push.example/abc",
    keys: { p256dh: "p", auth: "a" },
  }),
};

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

// Install a minimal "granted, push-capable" browser. Tests tweak from here.
function installBrowser({
  permission = "granted",
  existingSub = null as null | typeof FAKE_SUB,
}: { permission?: string; existingSub?: null | typeof FAKE_SUB } = {}) {
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(existingSub),
    subscribe: vi.fn().mockResolvedValue(FAKE_SUB),
  };
  vi.stubGlobal("window", {
    PushManager: function () {},
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal("navigator", {
    userAgent: "Mozilla/5.0 (Linux; Android 14)",
    maxTouchPoints: 1,
    serviceWorker: { ready: Promise.resolve({ pushManager }) },
  });
  vi.stubGlobal("Notification", { permission, requestPermission: vi.fn() });
  return { pushManager };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("subscribeForPush", () => {
  it("subscribes and POSTs the subscription on the happy path", async () => {
    const { pushManager } = installBrowser();
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/push/vapid") return res({ publicKey: VALID_KEY });
      return res({ ok: true });
    });

    const ok = await subscribeForPush();

    expect(ok).toBe(true);
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    // The subscription is actually persisted to the server.
    expect(apiFetchMock).toHaveBeenCalledWith(
      "/api/push/subscribe",
      expect.objectContaining({ method: "POST" })
    );
    expect(breadcrumbMock).toHaveBeenCalledWith("push", "subscribe.ok", { reused: false });
    expect(captureErrorMock).not.toHaveBeenCalled();
  });

  // THE regression: a placeholder/malformed key (the prod incident) must not
  // silently throw + swallow. It should be captured and produce NO subscription.
  it("captures an error and does NOT subscribe when the VAPID key is the placeholder", async () => {
    const { pushManager } = installBrowser();
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/push/vapid") return res({ publicKey: "<PUBLIC_KEY>" });
      return res({ ok: true });
    });

    const ok = await subscribeForPush();

    expect(ok).toBe(false);
    expect(captureErrorMock).toHaveBeenCalledTimes(1);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    // No POST to /api/push/subscribe — only the vapid GET happened.
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(apiFetchMock).toHaveBeenCalledWith("/api/push/vapid");
  });

  it("no-ops with a breadcrumb (no network) when permission isn't granted", async () => {
    installBrowser({ permission: "default" });

    const ok = await subscribeForPush();

    expect(ok).toBe(false);
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(breadcrumbMock).toHaveBeenCalledWith(
      "push",
      "subscribe.noop",
      expect.objectContaining({ reason: "not_granted" })
    );
  });

  it("captures an error when the persist POST fails (and returns false)", async () => {
    installBrowser();
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/push/vapid") return res({ publicKey: VALID_KEY });
      return res({ error: "boom" }, false, 500);
    });

    const ok = await subscribeForPush();

    expect(ok).toBe(false);
    expect(captureErrorMock).toHaveBeenCalledTimes(1);
  });

  it("reuses an existing subscription instead of creating a new one", async () => {
    const { pushManager } = installBrowser({ existingSub: FAKE_SUB });
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/push/vapid") return res({ publicKey: VALID_KEY });
      return res({ ok: true });
    });

    const ok = await subscribeForPush();

    expect(ok).toBe(true);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(breadcrumbMock).toHaveBeenCalledWith("push", "subscribe.ok", { reused: true });
  });
});
