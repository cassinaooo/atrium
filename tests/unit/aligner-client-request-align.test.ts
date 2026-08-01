import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the IAM client so idClientFor() yields a client without real google-auth; each test
// installs the `request` behaviour it needs. Sentry trace headers are a no-op.
// vi.hoisted — the vi.mock factories below are lifted above ordinary top-level consts.
const { request, logger } = vi.hoisted(() => ({
  request: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    async getIdTokenClient() {
      return { request, getRequestHeaders: async () => ({ Authorization: "Bearer test-token" }) };
    }
  },
}));
vi.mock("@sentry/nextjs", () => ({ getTraceData: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger }));

import { requestAlign } from "@/lib/aligner-client";

const BODY = { audio_key: "k1", speech_text: "hello there", sentence_offsets: [0], snippet_id: "s1", seg: 2 };

/** A gaxios-shaped rejection: the status lives on `err.response.status`. */
function httpError(status: number): Error & { response: { status: number } } {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status },
  });
}

function logCall(level: "info" | "warn", event: string) {
  return logger[level].mock.calls.find((c) => c[0] === event);
}

beforeEach(() => {
  process.env.ALIGNER_URL = "https://aligner.example.run.app";
  request.mockReset();
  logger.info.mockReset();
  logger.warn.mockReset();
});
afterEach(() => {
  delete process.env.ALIGNER_URL;
});

describe("requestAlign", () => {
  it("reports success and logs align.requested on a 2xx", async () => {
    request.mockResolvedValue({ status: 200, data: {} });
    expect(await requestAlign(BODY)).toBe(true);
    expect(logCall("info", "align.requested")).toBeTruthy();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  // The aligner answers 409 when the clip's audio isn't cached yet — the read-through
  // /align fires on a client miss, and the reader warms alignment AHEAD of playback, so a
  // not-yet-played paragraph legitimately has no audio. That is a normal state, not a
  // wiring failure: it must not be logged as one (it was ~290 bogus prod errors).
  it("treats a 409 (audio not cached yet) as expected — info, never a warn", async () => {
    request.mockRejectedValue(httpError(409));
    expect(await requestAlign(BODY)).toBe(false);
    const call = logCall("info", "align.request_no_audio");
    expect(call).toBeTruthy();
    expect(call![1]).toMatchObject({ audio_key: "k1", seg: 2 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("still warns on a genuine wiring failure (500)", async () => {
    request.mockRejectedValue(httpError(500));
    expect(await requestAlign(BODY)).toBe(false);
    expect(logCall("warn", "align.request_failed")).toBeTruthy();
    expect(logCall("info", "align.request_no_audio")).toBeUndefined();
  });

  it("still treats a timeout as dispatched (the alignment outlives the 4s wait)", async () => {
    request.mockRejectedValue(new Error("timeout of 4000ms exceeded"));
    expect(await requestAlign(BODY)).toBe(false);
    expect(logCall("info", "align.request_dispatched")).toBeTruthy();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("no-ops without ALIGNER_URL (feature off / not bootstrapped)", async () => {
    delete process.env.ALIGNER_URL;
    expect(await requestAlign(BODY)).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
