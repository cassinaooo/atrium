import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withLogging } from "@/lib/with-logging";
import { logger } from "@/lib/logger";

// withLogging logs full request/response bodies + a requestId (echoed in the
// x-request-id header) so a failed request traces end to end against the client's
// captureRequestFailure — while NEVER logging binary bodies (the TTS audio stream).
const ctx = { params: Promise.resolve({}) };
const reqOf = (url: string, init?: RequestInit) => new Request(url, init);

let logs: Array<Record<string, unknown>>;
beforeEach(() => {
  logs = [];
  vi.spyOn(logger, "info").mockImplementation((msg, c) => logs.push({ level: "info", msg, ...c }));
  vi.spyOn(logger, "error").mockImplementation((msg, c) => logs.push({ level: "error", msg, ...c }));
});
afterEach(() => vi.restoreAllMocks());

const find = (msg: string) => logs.find((l) => l.msg === msg);

describe("withLogging", () => {
  it("logs request + response JSON bodies and the client's requestId, and echoes x-request-id", async () => {
    const handler = withLogging(async () =>
      new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } })
    );
    const res = await handler(
      reqOf("http://x/api/items/link", {
        method: "POST",
        headers: { "content-type": "application/json", "x-request-id": "rid-1" },
        body: '{"url":"https://a"}',
      }),
      ctx
    );
    expect(res.headers.get("x-request-id")).toBe("rid-1");
    expect(find("api.request")).toMatchObject({
      requestId: "rid-1",
      method: "POST",
      path: "/api/items/link",
      body: '{"url":"https://a"}',
    });
    expect(find("api.response")).toMatchObject({ requestId: "rid-1", status: 200, body: '{"ok":true}' });
  });

  it("generates a requestId when the client didn't send one", async () => {
    const handler = withLogging(async () => new Response("{}", { status: 200 }));
    await handler(reqOf("http://x/api/items", { method: "GET" }), ctx);
    expect(find("api.request")!.requestId).toBeTruthy();
  });

  it("does NOT log binary response bodies (e.g. the TTS audio stream)", async () => {
    const handler = withLogging(async () =>
      new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mp4" } })
    );
    await handler(reqOf("http://x/api/snippets/a/tts", { method: "GET" }), ctx);
    expect(find("api.response")!.body).toBeUndefined();
  });

  it("logs a 500 + error message and rethrows when the handler throws", async () => {
    const boom = new Error("kaboom");
    const handler = withLogging(async () => {
      throw boom;
    });
    await expect(handler(reqOf("http://x/api/items", { method: "GET" }), ctx)).rejects.toBe(boom);
    expect(find("api.response")).toMatchObject({ level: "error", status: 500, error: "kaboom" });
  });
});
