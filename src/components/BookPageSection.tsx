"use client";

import { useState } from "react";
import { pageImageUrl, type BookPage } from "@/lib/books";

// One scan page of the side-by-side book reader: original (diplomatic
// transcription) beside the pt-BR translation, paragraph-aligned. The toggle
// swaps the ORIGINAL column for the page scan — the translation always stays
// readable. Blank pages (covers, flyleaves) render the scan only.
//
// Wide (≥720px, the Fold 6 unfolded target): two columns. Narrow (folded):
// the columns stack per paragraph pair, so original and translation stay
// adjacent instead of a screen apart.
export default function BookPageSection({
  page,
  imageBase,
}: {
  page: BookPage;
  imageBase: string;
}) {
  const [showScan, setShowScan] = useState(false);
  const scanUrl = pageImageUrl({ imageBase }, page);

  if (page.blank) {
    return (
      <section className="book-page book-page-blank" data-testid="book-page" data-blank="true">
        <div className="book-pagehead">
          <span className="book-pageno">p. {page.n}</span>
          {page.note ? <span className="book-blanknote">{page.note}</span> : null}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="book-scan" data-testid="page-scan" src={scanUrl} alt={`Página ${page.n} — ${page.note || "sem texto impresso"}`} loading="lazy" />
      </section>
    );
  }

  return (
    <section className="book-page" data-testid="book-page">
      <div className="book-pagehead">
        <span className="book-pageno">p. {page.n}</span>
        <button
          type="button"
          className="book-toggle"
          data-testid="scan-toggle"
          aria-pressed={showScan}
          onClick={() => setShowScan((s) => !s)}
        >
          {showScan ? "Transcrição" : "Original"}
        </button>
      </div>
      {showScan ? (
        <div className="book-cols book-cols-scan">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="book-scan" data-testid="page-scan" src={scanUrl} alt={`Página ${page.n} do original digitalizado`} loading="lazy" />
          <div className="book-col book-col-t">
            {page.paragraphs.map((par, i) => (
              <p key={i} data-testid="para-translation" className={par.cont ? "book-cont" : undefined}>
                {par.t}
              </p>
            ))}
          </div>
        </div>
      ) : (
        <div className="book-cols">
          {page.paragraphs.map((par, i) => (
            <div className="book-pair" key={i}>
              <p lang="enm" data-testid="para-original" className={`book-o${par.cont ? " book-cont" : ""}`}>
                {par.o}
              </p>
              <p lang="pt-BR" data-testid="para-translation" className={`book-t${par.cont ? " book-cont" : ""}`}>
                {par.t}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
