import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "../../..");

describe("Offline download machinery is removed", () => {
  describe("File upload API routes are deleted", () => {
    it("src/app/api/items/file/route.ts does not exist", () => {
      expect(existsSync(resolve(ROOT, "src/app/api/items/file/route.ts"))).toBe(false);
    });

    it("src/app/api/items/file/confirm/route.ts does not exist", () => {
      expect(existsSync(resolve(ROOT, "src/app/api/items/file/confirm/route.ts"))).toBe(false);
    });

    it("src/app/api/items/[id]/file-url/route.ts does not exist", () => {
      expect(existsSync(resolve(ROOT, "src/app/api/items/[id]/file-url/route.ts"))).toBe(false);
    });
  });

  describe("Offline storage libraries are deleted", () => {
    it("src/lib/offline-db.ts does not exist", () => {
      expect(existsSync(resolve(ROOT, "src/lib/offline-db.ts"))).toBe(false);
    });

    it("src/lib/sync.ts does not exist", () => {
      expect(existsSync(resolve(ROOT, "src/lib/sync.ts"))).toBe(false);
    });
  });

  describe("PWA / service worker artefacts are removed", () => {
    it("public/sw.js does not exist", () => {
      expect(existsSync(resolve(ROOT, "public/sw.js"))).toBe(false);
    });

    it("next.config.ts does not import next-pwa", async () => {
      const { readFileSync } = await import("node:fs");
      const config = readFileSync(resolve(ROOT, "next.config.ts"), "utf8");
      expect(config).not.toMatch(/next-pwa/);
    });
  });
});
