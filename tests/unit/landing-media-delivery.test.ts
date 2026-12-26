import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

const INDEX = read("landing/index.html");
const VERCEL_JSON = JSON.parse(read("landing/vercel.json"));
const NEXT_CONFIG = read("next.config.ts");

describe("landing demo videos and static-origin safety", () => {
  const sources = [...INDEX.matchAll(/<source\s+src="([^"]+)"/g)].map((m) => m[1]);

  it("has the four demo videos", () => {
    expect(sources).toHaveLength(4);
  });

  it("every <source> points at a /media/*.mp4 path with no hardcoded personal Vercel URL", () => {
    for (const src of sources) {
      expect(src).toMatch(/^\/media\/.+\.mp4$/);
      expect(src).not.toMatch(/vercel\.app/);
    }
  });

  it("next.config.ts reads LANDING_ORIGIN from env without hardcoding a deploy URL", () => {
    expect(NEXT_CONFIG).toContain("process.env.LANDING_ORIGIN");
    expect(NEXT_CONFIG).not.toMatch(/vercel\.app/);
  });
});

describe("landing CSP allows self-hosted video fetches", () => {
  it("media-src grants 'self'", () => {
    const csp = VERCEL_JSON.headers
      .flatMap((h: { headers: { key: string; value: string }[] }) => h.headers)
      .find((h: { key: string }) => h.key === "Content-Security-Policy")?.value as string;
    expect(csp).toBeTruthy();
    const mediaSrc = csp.split(";").map((d: string) => d.trim()).find((d: string) => d.startsWith("media-src"));
    expect(mediaSrc).toContain("'self'");
    expect(mediaSrc).not.toMatch(/vercel\.app/);
  });
});

describe("shared caches never store /media partials (defense-in-depth)", () => {
  it("serves /media with CDN-Cache-Control: no-store (browser caching untouched)", () => {
    const media = VERCEL_JSON.headers.find(
      (h: { source: string }) => h.source === "/media/(.*)",
    );
    expect(media).toBeTruthy();
    const cdn = media.headers.find((h: { key: string }) => h.key === "CDN-Cache-Control");
    expect(cdn?.value).toBe("no-store");
    const cc = media.headers.find((h: { key: string }) => h.key === "Cache-Control");
    expect(cc?.value).toContain("max-age=604800");
  });
});
