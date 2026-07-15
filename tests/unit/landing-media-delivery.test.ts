import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Demo videos must be fetched DIRECTLY from the landing project's origin, never
// through the apex /media proxy rewrite. The app project's edge cache in front
// of that rewrite does not key on the Range header and stores 206 partial
// responses as the whole resource — so the first pause/resume (Range: bytes=N-)
// poisons the bare URL for EVERY visitor for Cache-Control's max-age (a week):
// playback can't resume and the video won't load even after a refresh. The
// landing origin's native static serving handles Range correctly, so <source>
// URLs go straight there. Proven on prod 2026-07-15 (see PR fix/landing-demo-videos).

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

const INDEX = read("landing/index.html");
const VERCEL_JSON = JSON.parse(read("landing/vercel.json"));
const NEXT_CONFIG = read("next.config.ts");

// The one URL we own for the landing project (team-scoped — the bare
// atrium-landing.vercel.app subdomain is squatted by a third party).
const LANDING_ORIGIN = "https://atrium-landing-willianscfa-3853s-projects.vercel.app";

describe("landing demo videos bypass the apex /media proxy", () => {
  const sources = [...INDEX.matchAll(/<source\s+src="([^"]+)"/g)].map((m) => m[1]);

  it("has the four demo videos", () => {
    expect(sources).toHaveLength(4);
  });

  it("every <source> is an absolute URL on the landing origin", () => {
    for (const src of sources) {
      expect(src, `video source must not ride the range-poisonable proxy: ${src}`).toMatch(
        new RegExp(`^${LANDING_ORIGIN}/media/.+\\.mp4$`),
      );
    }
  });

  it("uses the same landing origin as next.config.ts LANDING_ORIGIN (anti-drift)", () => {
    // If the landing project is ever renamed, both the rewrite target and the
    // video URLs must move together.
    expect(NEXT_CONFIG).toContain(`"${LANDING_ORIGIN}"`);
  });
});

describe("landing CSP allows the direct-origin video fetch", () => {
  it("media-src grants the landing origin (redirect-free direct loads)", () => {
    const csp = VERCEL_JSON.headers
      .flatMap((h: { headers: { key: string; value: string }[] }) => h.headers)
      .find((h: { key: string }) => h.key === "Content-Security-Policy")?.value as string;
    expect(csp).toBeTruthy();
    const mediaSrc = csp.split(";").map((d: string) => d.trim()).find((d: string) => d.startsWith("media-src"));
    expect(mediaSrc).toContain("'self'");
    expect(mediaSrc).toContain(LANDING_ORIGIN);
  });
});

describe("shared caches never store /media partials (defense-in-depth)", () => {
  it("serves /media with CDN-Cache-Control: no-store (browser caching untouched)", () => {
    // Belt-and-braces for the assets that STILL ride the proxy (posters, VTT,
    // fonts — never range-requested today): no Vercel edge cache may store
    // them, so a future range-requested asset on this path can't poison the
    // URL. Browsers ignore CDN-Cache-Control, so max-age still applies there.
    const media = VERCEL_JSON.headers.find(
      (h: { source: string }) => h.source === "/media/(.*)",
    );
    expect(media).toBeTruthy();
    const cdn = media.headers.find((h: { key: string }) => h.key === "CDN-Cache-Control");
    expect(cdn?.value).toBe("no-store");
    // The browser-facing cache policy stays.
    const cc = media.headers.find((h: { key: string }) => h.key === "Cache-Control");
    expect(cc?.value).toContain("max-age=604800");
  });
});
