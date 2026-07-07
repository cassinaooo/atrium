import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// Guards the Atrium brand identity (logo / PWA shell / favicon) so the manifest,
// icon set, and name can't silently drift back to the old "Reader" assets.
// See the atrium-identity PR. Colours track globals.css: --paper #fdfaf7,
// --ink #262219, --accent #a75e0c.
const ROOT = process.cwd();
const manifest = JSON.parse(
  readFileSync(join(ROOT, "public/manifest.json"), "utf8"),
);

describe("PWA manifest identity", () => {
  it("is named Atrium", () => {
    expect(manifest.name).toBe("Atrium");
    expect(manifest.short_name).toBe("Atrium");
  });

  it("uses the warm-paper brand colours for theme + background", () => {
    // globals.css is the source of truth for colour (--paper / --accent).
    expect(manifest.background_color).toBe("#fdfaf7");
    expect(manifest.theme_color).toBe("#fdfaf7");
  });

  it("ships both 192 + 512 icons in 'any' and 'maskable' purposes", () => {
    const byPurpose = (p: string) =>
      (manifest.icons as Array<{ sizes: string; purpose: string; src: string }>)
        .filter((i) => i.purpose === p)
        .map((i) => parseInt(i.sizes.split("x")[0], 10));
    for (const purpose of ["any", "maskable"]) {
      expect(byPurpose(purpose)).toEqual(expect.arrayContaining([192, 512]));
    }
  });

  it("points only at static icon files that exist (no dynamic /api/icon route)", () => {
    for (const icon of manifest.icons as Array<{ src: string }>) {
      // Icons live under the /app base path; on disk they are public/icons/*.
      expect(icon.src.startsWith("/app/icons/"), `${icon.src} should be static`).toBe(
        true,
      );
      expect(
        existsSync(join(ROOT, "public", icon.src.replace(/^\/app\//, ""))),
        `${icon.src} should exist on disk`,
      ).toBe(true);
    }
  });
});

describe("brand asset files", () => {
  const files = [
    "src/app/favicon.ico",
    "src/app/icon.svg",
    "src/app/apple-icon.png",
    "src/app/opengraph-image.png",
    "src/app/twitter-image.png",
    "public/atrium-mark.svg",
    "public/atrium-logo.svg",
  ];
  it.each(files)("%s is present", (f) => {
    expect(existsSync(join(ROOT, f))).toBe(true);
  });

  it("the favicon is no longer the old blue Reader mark", () => {
    // The mark is a warm-paper tile with the graphite squared-A + bronze crossbar.
    const svg = readFileSync(join(ROOT, "src/app/icon.svg"), "utf8");
    expect(svg).toContain("#fdfaf7"); // --paper ground
    expect(svg).toContain("#a75e0c"); // --accent crossbar
    expect(svg).not.toContain("#2563EB"); // old Reader blue
  });
});
