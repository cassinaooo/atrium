import { describe, it, expect } from "vitest";
import { clipVersion } from "@/lib/clip-version";

// clipVersion is the browser-side `?v=` cache-bust token for a TTS clip URL. It does
// NOT have to equal the server's sha256 storage key (the route derives that from
// ?seg=N) — it only has to be deterministic and content-sensitive. See clip-version.ts.
describe("clipVersion", () => {
  it("is deterministic for the same text", () => {
    expect(clipVersion("hello world")).toBe(clipVersion("hello world"));
  });

  it("changes when the text changes (so the browser refetches edited/refined audio)", () => {
    expect(clipVersion("hello world")).not.toBe(clipVersion("hello world!"));
    expect(clipVersion("First paragraph.")).not.toBe(clipVersion("Second paragraph."));
  });

  it("returns a non-empty url-safe token", () => {
    const v = clipVersion("Some spoken sentence for a paragraph.");
    expect(v).toMatch(/^[0-9a-z]+$/);
    expect(v.length).toBeGreaterThan(0);
  });

  it("handles empty input without throwing", () => {
    expect(typeof clipVersion("")).toBe("string");
  });
});
