import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { validateBookManifest, pageImageUrl, type BookManifest } from "@/lib/books";

// The side-by-side book reader (atriumreader.com/books/…) renders straight from
// a committed manifest produced by the offline OCR→correction→translation
// pipeline (scripts/troye-pipeline/). These tests pin the data contract the UI
// depends on, and validate the real committed manifest so a bad pipeline run
// can't ship a broken reading page.

const MANIFEST_PATH = resolve(__dirname, "../../content/books/historyes-of-troye.json");

function loadManifest(): BookManifest {
  return JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
}

describe("book manifest validator", () => {
  const valid: BookManifest = {
    slug: "historyes-of-troye",
    title: "The Recuyell of the Historyes of Troye",
    author: "Raoul le Fèvre, translated by William Caxton (1475)",
    imageBase: "https://storage.googleapis.com/reader-app-496702-books/historyes-of-troye/pages",
    pages: [
      {
        n: 1,
        image: "page-001.jpg",
        paragraphs: [{ o: "Here begynneth the volume", t: "Aqui começa o volume" }],
      },
      {
        n: 2,
        image: "page-002.jpg",
        paragraphs: [
          { o: "whyche is moder and nourysshar of vyces", t: "que é mãe e nutriz dos vícios", cont: true },
        ],
      },
    ],
  };

  it("accepts a well-formed manifest", () => {
    expect(validateBookManifest(valid)).toEqual([]);
  });

  it("accepts blank (no printed text) pages and enforces their emptiness", () => {
    const blankPage = { n: 3, image: "page-003.jpg", blank: true, note: "front cover", paragraphs: [] };
    const m = { ...valid, pages: [...valid.pages, blankPage] };
    expect(validateBookManifest(m)).toEqual([]);
    // blank page carrying paragraphs is invalid, as is a non-blank empty page
    const bad1 = { ...valid, pages: [...valid.pages, { ...blankPage, paragraphs: [{ o: "x", t: "y" }] }] };
    expect(validateBookManifest(bad1)).not.toEqual([]);
    const bad2 = { ...valid, pages: [...valid.pages, { n: 3, image: "page-003.jpg", paragraphs: [] }] };
    expect(validateBookManifest(bad2)).not.toEqual([]);
  });

  it("rejects pages out of order or with duplicate numbers", () => {
    const m = { ...valid, pages: [valid.pages[1], valid.pages[0]] };
    expect(validateBookManifest(m)).not.toEqual([]);
    const dup = { ...valid, pages: [valid.pages[0], { ...valid.pages[1], n: 1 }] };
    expect(validateBookManifest(dup)).not.toEqual([]);
  });

  it("rejects empty transcription or translation text", () => {
    const m = {
      ...valid,
      pages: [{ n: 1, image: "page-001.jpg", paragraphs: [{ o: "", t: "x" }] }],
    };
    expect(validateBookManifest(m)).not.toEqual([]);
    const m2 = {
      ...valid,
      pages: [{ n: 1, image: "page-001.jpg", paragraphs: [{ o: "x", t: "  " }] }],
    };
    expect(validateBookManifest(m2)).not.toEqual([]);
  });

  it("rejects a trailing slash on imageBase and non-conforming image names", () => {
    expect(validateBookManifest({ ...valid, imageBase: valid.imageBase + "/" })).not.toEqual([]);
    const m = {
      ...valid,
      pages: [{ n: 1, image: "1.jpeg", paragraphs: [{ o: "x", t: "y" }] }],
    };
    expect(validateBookManifest(m)).not.toEqual([]);
  });

  it("builds page image URLs from imageBase", () => {
    expect(pageImageUrl(valid, valid.pages[0])).toBe(
      "https://storage.googleapis.com/reader-app-496702-books/historyes-of-troye/pages/page-001.jpg",
    );
  });
});

describe("committed historyes-of-troye manifest", () => {
  it("exists (pipeline output is committed with the feature)", () => {
    expect(existsSync(MANIFEST_PATH)).toBe(true);
  });

  it("validates against the contract", () => {
    expect(validateBookManifest(loadManifest())).toEqual([]);
  });

  it("covers the MVP scope: 50 pages, every printed page translated", () => {
    const m = loadManifest();
    expect(m.pages.length).toBe(50);
    for (const p of m.pages) {
      if (!p.blank) expect(p.paragraphs.length).toBeGreaterThan(0);
    }
    // The scan opens with a few covers/flyleaves, but the bulk must be text.
    expect(m.pages.filter((p) => !p.blank).length).toBeGreaterThanOrEqual(40);
  });
});

// The reader must be reachable at the bare apex (atriumreader.com/books/…,
// atrm.app/books/… via the domain redirect). Next rejects same-app REWRITES
// from outside the basePath ("invalid external rewrite"), so — like /privacy —
// the apex path 308-redirects into /app. Same guard style as
// csp-telemetry.test.ts: assert on the config source so a refactor can't
// silently drop it.
describe("apex /books redirect", () => {
  const CONFIG = readFileSync(resolve(__dirname, "../../next.config.ts"), "utf8");

  it("redirects /books/:path* into the /app basePath", () => {
    expect(CONFIG).toMatch(/source:\s*"\/books\/:path\*"/);
    expect(CONFIG).toMatch(/destination:\s*`\$\{BASE_PATH\}\/books\/:path\*`/);
  });

  it("CSP grants GCS for the pre-rendered book audio (media-src AND connect-src)", () => {
    // The gapless MSE engine fetch()es clips (connect-src) and the native
    // fallback plays them directly (media-src). Dropping either grant makes
    // book audio fail SILENTLY — same class as the media-src blob: gotcha.
    const media = CONFIG.match(/"media-src[^"]*"/)?.[0] ?? "";
    const connect = CONFIG.match(/"connect-src[^"]*"/)?.[0] ?? "";
    expect(media).toContain("https://storage.googleapis.com");
    expect(connect).toContain("https://storage.googleapis.com");
  });
});
