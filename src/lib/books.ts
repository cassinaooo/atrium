// Data contract for the public side-by-side book reader
// (atriumreader.com/books/…). The manifest is produced offline by
// scripts/troye-pipeline/ and committed under content/books/; the route
// renders it directly, so this validator is the seam that keeps a bad
// pipeline run from shipping a broken page (enforced by
// tests/unit/books.test.ts against the committed file).

export type BookParagraph = {
  /** Diplomatic transcription of the original (spelling, ſ/þ/macrons preserved). */
  o: string;
  /** Brazilian Portuguese translation, paragraph-aligned 1:1 with `o`. */
  t: string;
  /**
   * Speakable normalization of `o` for TTS/alignment (ſ→s, þͤ→the, u/v
   * modernized). Required on printed pages once `audioBase` is set — the
   * pre-rendered clips were synthesized from exactly this text.
   */
  os?: string;
  /** True when this paragraph continues a sentence begun on the previous page. */
  cont?: boolean;
};

export type BookPage = {
  /** 1-based, consecutive scan page number. */
  n: number;
  /** Page-scan image filename under `imageBase` (page-NNN.jpg). */
  image: string;
  /** True for pages with no printed body text (covers, flyleaves). */
  blank?: boolean;
  /** Short description for blank pages ("front cover"). */
  note?: string;
  paragraphs: BookParagraph[];
};

export type BookManifest = {
  slug: string;
  title: string;
  author: string;
  /** Absolute https base for page scans (no trailing slash). */
  imageBase: string;
  /**
   * Absolute https base for pre-rendered paragraph clips + markers (no
   * trailing slash). Absent = no audio published; the reader renders plain.
   */
  audioBase?: string;
  /**
   * Where the login prompt's CTA sends readers — the /i/<short> claim link of
   * the agent-owned chapter list (falls back to a plain login link when unset).
   */
  claimUrl?: string;
  pages: BookPage[];
};

const IMAGE_NAME = /^page-\d{3}\.jpg$/;

/** Returns a list of contract violations; empty array = valid. */
export function validateBookManifest(manifest: unknown): string[] {
  const problems: string[] = [];
  const m = manifest as BookManifest;

  if (!m || typeof m !== "object") return ["manifest is not an object"];
  for (const key of ["slug", "title", "author", "imageBase"] as const) {
    if (typeof m[key] !== "string" || !m[key].trim()) problems.push(`missing/empty ${key}`);
  }
  if (typeof m.imageBase === "string") {
    if (!m.imageBase.startsWith("https://")) problems.push("imageBase must be https");
    if (m.imageBase.endsWith("/")) problems.push("imageBase must not end with a slash");
  }
  if (m.audioBase !== undefined) {
    if (typeof m.audioBase !== "string" || !m.audioBase.startsWith("https://")) {
      problems.push("audioBase must be https");
    } else if (m.audioBase.endsWith("/")) {
      problems.push("audioBase must not end with a slash");
    }
  }
  if (!Array.isArray(m.pages) || m.pages.length === 0) {
    problems.push("pages missing or empty");
    return problems;
  }

  m.pages.forEach((p, i) => {
    const where = `page[${i}]`;
    if (p.n !== i + 1) problems.push(`${where}: expected n=${i + 1}, got ${p.n} (pages must be consecutive from 1)`);
    if (typeof p.image !== "string" || !IMAGE_NAME.test(p.image)) {
      problems.push(`${where}: image must match page-NNN.jpg`);
    }
    if (!Array.isArray(p.paragraphs)) {
      problems.push(`${where}: paragraphs missing`);
      return;
    }
    if (p.blank) {
      if (p.paragraphs.length > 0) problems.push(`${where}: blank page must have no paragraphs`);
    } else if (p.paragraphs.length === 0) {
      problems.push(`${where}: printed page must have at least one paragraph`);
    }
    p.paragraphs.forEach((par, j) => {
      if (typeof par.o !== "string" || !par.o.trim()) problems.push(`${where}.paragraphs[${j}]: empty original`);
      // Line-break hyphens are a typesetting artifact the pipeline must join —
      // one reaching the manifest means a correction batch skipped rule 4.
      if (typeof par.o === "string" && par.o.includes("⸗")) {
        problems.push(`${where}.paragraphs[${j}]: unjoined line-break hyphen (⸗) in original`);
      }
      if (typeof par.t !== "string" || !par.t.trim()) problems.push(`${where}.paragraphs[${j}]: empty translation`);
      if (par.cont && j !== 0) problems.push(`${where}.paragraphs[${j}]: cont is only valid on the first paragraph`);
      // Audio published → every printed paragraph must carry the speakable
      // text its clip was synthesized from (the player derives nothing else).
      if (m.audioBase && (typeof par.os !== "string" || !par.os.trim())) {
        problems.push(`${where}.paragraphs[${j}]: audioBase is set but speakable text (os) is missing`);
      }
    });
  });

  return problems;
}

export function pageImageUrl(manifest: Pick<BookManifest, "imageBase">, page: Pick<BookPage, "image">): string {
  return `${manifest.imageBase}/${page.image}`;
}
