import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// apiFetch is the ONE client seam that turns a swallowed API failure into a full
// diagnostic. These tests mock the telemetry capture + global fetch and assert it:
// tags the request, captures (with bodies) on failure, leaves the Response intact
// for the caller, and stays a transparent passthrough on success.
const { captureRequestFailure } = vi.hoisted(() => ({ captureRequestFailure: vi.fn() }));
vi.mock("@/lib/telemetry", () => ({ captureRequestFailure }));

import { apiFetch } from "@/lib/api-fetch";

const realFetch = global.fetch;
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  global.fetch = realFetch;
});

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  global.fetch = vi.fn(impl) as unknown as typeof fetch;
}
const json = (body: string, status: number) =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

describe("apiFetch", () => {
  it("adds an x-request-id header to the request", async () => {
    let seen: Headers | undefined;
    mockFetch(async (_url, init) => {
      seen = new Headers(init?.headers);
      return json("{}", 200);
    });
    await apiFetch("/api/items");
    expect(seen?.get("x-request-id")).toBeTruthy();
  });

  it("is a transparent passthrough on a 2xx response (no capture)", async () => {
    mockFetch(async () => json("{}", 200));
    const res = await apiFetch("/api/items");
    expect(res.status).toBe(200);
    expect(captureRequestFailure).not.toHaveBeenCalled();
  });

  it("captures status + request/response bodies on a non-2xx and still returns it", async () => {
    mockFetch(async () => json('{"error":"nope"}', 500));
    const res = await apiFetch("/api/items/link", {
      method: "POST",
      body: JSON.stringify({ url: "https://x" }),
    });
    expect(res.status).toBe(500); // returned unchanged
    expect(captureRequestFailure).toHaveBeenCalledTimes(1);
    const [, ctx] = captureRequestFailure.mock.calls[0];
    expect(ctx).toMatchObject({
      method: "POST",
      status: 500,
      requestBody: JSON.stringify({ url: "https://x" }),
      responseBody: '{"error":"nope"}',
    });
    expect(ctx.requestId).toBeTruthy();
  });

  it("does not consume the response body — the caller can still read it", async () => {
    mockFetch(async () => json('{"error":"x"}', 400));
    const res = await apiFetch("/api/x", { method: "POST" });
    await expect(res.json()).resolves.toEqual({ error: "x" });
  });

  it("captures with status null and rethrows on a network error", async () => {
    const boom = new TypeError("network error");
    mockFetch(async () => {
      throw boom;
    });
    await expect(apiFetch("/api/items")).rejects.toBe(boom);
    expect(captureRequestFailure).toHaveBeenCalledTimes(1);
    const [err, ctx] = captureRequestFailure.mock.calls[0];
    expect(err).toBe(boom);
    expect(ctx.status).toBeNull();
  });
});
