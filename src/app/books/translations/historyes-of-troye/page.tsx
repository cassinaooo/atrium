import type { Metadata } from "next";
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { validateBookManifest, type BookManifest } from "@/lib/books";
import BookExperience from "@/components/BookExperience";

// PUBLIC route (like /privacy, /terms): no auth() call — the book is meant to
// be shared with the open web. Reached without the /app prefix through the
// apex rewrite in next.config.ts (atriumreader.com/books/…; atrm.app redirects
// here at the domain level).
//
// Everything renders from the committed pipeline manifest — no DB, no client
// fetch. The per-page "original ⇄ scan" toggle is the only client state
// (BookPageSection is a client component).

const MANIFEST_PATH = path.join(process.cwd(), "content/books/historyes-of-troye.json");

function loadManifest(): BookManifest {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as BookManifest;
  const assetsBase = process.env.BOOK_ASSETS_BASE_URL?.replace(/\/+$/, "");
  if (assetsBase) {
    manifest.imageBase = `${assetsBase}/historyes-of-troye/pages`;
    manifest.audioBase = `${assetsBase}/historyes-of-troye/audio`;
  }
  if (process.env.BOOK_TROYE_CLAIM_URL) {
    manifest.claimUrl = process.env.BOOK_TROYE_CLAIM_URL;
  }
  const problems = validateBookManifest(manifest);
  if (problems.length) throw new Error(`invalid book manifest: ${problems.join("; ")}`);
  return manifest;
}

export const metadata: Metadata = {
  title: "The Recuyell of the Historyes of Troye · Atrium",
  description:
    "Caxton's 1473–74 Recuyell of the Historyes of Troye — diplomatic transcription beside a Brazilian Portuguese translation, with the original page scans.",
};

export default function HistoryesOfTroyePage() {
  const book = loadManifest();
  return (
    <div className="book-reader">
      <header className="legal-head">
        <Link href="/" className="legal-home" aria-label="Atrium home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/app/atrium-mark.svg" alt="" width={28} height={28} />
          <span className="wordmark">Atrium</span>
        </Link>
      </header>
      <main className="book-main">
        <div className="book-titlehead">
          <h1>{book.title}</h1>
          <p className="book-byline">{book.author}</p>
          <p className="book-note">
            Transcrição diplomática ao lado da tradução para o português do Brasil.
            Toque em &ldquo;Original&rdquo; para ver a página digitalizada
            {book.audioBase ? " — ou toque em um parágrafo para ouvir" : ""}.
          </p>
        </div>
        <BookExperience book={book} />
      </main>
    </div>
  );
}
