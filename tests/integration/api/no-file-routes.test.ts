import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "../../..");

// The OLD abandoned offline-download attempt (file uploads + offline-db + sync +
// a next-pwa/workbox generated worker) stays gone. The CURRENT offline-download
// feature (feature/offline-clips-download) deliberately takes a different shape:
// a hand-rolled service worker using the Cache API (see public/sw.js +
// src/lib/offline-cache.ts), NO IndexedDB, NO next-pwa/workbox.
describe("Legacy offline-download machinery stays gone", () => {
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

  describe("Offline service worker is hand-rolled (Cache API), not generated", () => {
    // The offline-reading feature uses a hand-written service worker with the
    // Cache API (deliberately chosen over IndexedDB, so a single SW serves the
    // reader's audio/align/snippet calls transparently). What must stay gone is a
    // GENERATED worker (next-pwa/workbox) and IndexedDB/background-sync.
    it("public/sw.js is hand-rolled, with no workbox/IndexedDB", () => {
      const swPath = resolve(ROOT, "public/sw.js");
      if (!existsSync(swPath)) return; // absence is also acceptable
      const sw = readFileSync(swPath, "utf8");
      expect(sw).not.toMatch(/indexedDB/i);
      expect(sw).not.toMatch(/workbox/i);
      expect(sw).not.toMatch(/importScripts/);
    });

    it("next.config.ts does not import next-pwa", () => {
      const config = readFileSync(resolve(ROOT, "next.config.ts"), "utf8");
      expect(config).not.toMatch(/next-pwa/);
    });
  });
});
