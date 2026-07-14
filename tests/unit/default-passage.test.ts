import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PASSAGE } from "@/lib/default-passage";

// The onboarding passage seeded on first sign-in (see provision-user.ts). These
// guards keep the swappable copy honest: no leftover author placeholders, and
// every embedded screencap resolves to a real committed asset (a broken image
// ref would silently 404 in a brand-new user's very first screen).
describe("DEFAULT_PASSAGE", () => {
  it("has a title and body", () => {
    expect(DEFAULT_PASSAGE.title.trim().length).toBeGreaterThan(0);
    expect(DEFAULT_PASSAGE.body_markdown.trim().length).toBeGreaterThan(0);
  });

  it("is marked as the sample passage (origin drives the sample-listening funnel)", () => {
    expect(DEFAULT_PASSAGE.origin).toBe("sample");
  });

  it("has no unfilled {…} author placeholders", () => {
    expect(DEFAULT_PASSAGE.body_markdown).not.toMatch(/\{[^}]*(screencap|screen cap|editor)[^}]*\}/i);
  });

  it("references only screencaps that exist under public/", () => {
    const refs = [...DEFAULT_PASSAGE.body_markdown.matchAll(/!\[[^\]]*\]\((\/app\/[^)]+)\)/g)].map(
      (m) => m[1]
    );
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      // "/app/onboarding/x.png" (basePath-prefixed) -> "public/onboarding/x.png"
      const rel = ref.replace(/^\/app\//, "");
      expect(existsSync(join(process.cwd(), "public", rel)), `missing asset: ${ref}`).toBe(true);
    }
  });
});
