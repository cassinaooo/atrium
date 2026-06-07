import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Regression guard for the production crash where the snippet view page and the
// share route imported jsdom (via render-markdown.ts / extract.ts). jsdom
// synchronously require()s an ESM-only module and throws ERR_REQUIRE_ESM on
// Vercel's Node runtime, crashing any route that imports it. Nothing under src/
// may import jsdom — server HTML sanitization uses sanitize-html (pure JS) and
// metadata parsing uses fetch-meta (regex, no DOM). See AGENTS.md.
const SRC = resolve(__dirname, "../../src");
const IMPORT_JSDOM = /(?:import[^;]*from\s*|require\(\s*)["']jsdom["']/;

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = resolve(dir, e.name);
    if (e.isDirectory()) return tsFiles(full);
    return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

describe("src/ is jsdom-free (Vercel Node runtime safety)", () => {
  it("no file under src/ imports jsdom", () => {
    // Positive control: if the regex breaks, the whole guard silently passes —
    // pin that it matches the import/require forms it must catch (and not others).
    expect(IMPORT_JSDOM.test('import { JSDOM } from "jsdom"')).toBe(true);
    expect(IMPORT_JSDOM.test("const x = require('jsdom')")).toBe(true);
    expect(IMPORT_JSDOM.test('import sanitizeHtml from "sanitize-html"')).toBe(false);

    const offenders = tsFiles(SRC).filter((f) =>
      IMPORT_JSDOM.test(readFileSync(f, "utf8"))
    );
    expect(offenders, `These modules import jsdom and will crash on Vercel:\n${offenders.join("\n")}`).toEqual([]);
  });
});
