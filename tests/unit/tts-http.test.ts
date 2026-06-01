import { describe, it, expect } from "vitest";
import { bufferedAudioResponse, wantsBufferedAudio } from "@/lib/tts-http";

const BUF = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]); // 10 bytes
const reqWith = (headers: Record<string, string> = {}, url = "http://x/a/tts") =>
  new Request(url, { headers });

describe("wantsBufferedAudio", () => {
  it("is true when ?buffered=1", () => {
    expect(wantsBufferedAudio(reqWith({}, "http://x/a/tts?buffered=1"))).toBe(true);
  });
  it("is true when a Range header is present", () => {
    expect(wantsBufferedAudio(reqWith({ range: "bytes=0-" }))).toBe(true);
  });
  it("is false for a plain streaming request", () => {
    expect(wantsBufferedAudio(reqWith({}, "http://x/a/tts?v=abc"))).toBe(false);
  });
});

describe("bufferedAudioResponse", () => {
  it("returns a full 200 with Content-Length + Accept-Ranges when no Range", async () => {
    const res = bufferedAudioResponse(BUF, reqWith());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mpeg");
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await res.arrayBuffer()).equals(BUF)).toBe(true);
  });

  it("returns 206 with the requested byte slice for a Range request", async () => {
    const res = bufferedAudioResponse(BUF, reqWith({ range: "bytes=2-5" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(res.headers.get("content-length")).toBe("4");
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(Buffer.from([2, 3, 4, 5]))).toBe(true);
  });

  it("handles an open-ended range (bytes=4-)", async () => {
    const res = bufferedAudioResponse(BUF, reqWith({ range: "bytes=4-" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 4-9/10");
    expect(res.headers.get("content-length")).toBe("6");
  });

  it("clamps an end past the buffer", async () => {
    const res = bufferedAudioResponse(BUF, reqWith({ range: "bytes=8-99" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 8-9/10");
  });

  it("returns 416 for an unsatisfiable range", async () => {
    const res = bufferedAudioResponse(BUF, reqWith({ range: "bytes=50-60" }));
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */10");
  });

  it("ignores a malformed Range header (serves full 200)", async () => {
    const res = bufferedAudioResponse(BUF, reqWith({ range: "weird" }));
    expect(res.status).toBe(200);
  });
});
