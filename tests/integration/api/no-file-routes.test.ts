import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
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

  describe("Offline service-worker machinery is removed", () => {
    // The installable-PWA feature (PR #34) ships a minimal hand-written
    // service worker for installability. That's fine — what must stay gone is
    // the offline-download machinery: next-pwa's generated worker plus any
    // Cache API / IndexedDB / background-sync usage.
    it("public/sw.js, if present, is the minimal install shim with no offline caching", () => {
      const swPath = resolve(ROOT, "public/sw.js");
      if (!existsSync(swPath)) return; // absence is also acceptable
      const sw = readFileSync(swPath, "utf8");
      expect(sw).not.toMatch(/caches\b/);
      expect(sw).not.toMatch(/CacheStorage/);
      expect(sw).not.toMatch(/indexedDB/i);
      expect(sw).not.toMatch(/workbox/i);
    });

    it("next.config.ts does not import next-pwa", () => {
      const config = readFileSync(resolve(ROOT, "next.config.ts"), "utf8");
      expect(config).not.toMatch(/next-pwa/);
    });
  });
});
