"use client";

import { useState } from "react";
import { pageImageUrl, type BookPage } from "@/lib/books";
import { displaySentenceRanges, type BookLang, type BookMarkers } from "@/lib/books-audio";

// One scan page of the side-by-side book reader: original (diplomatic
// transcription) beside the pt-BR translation, paragraph-aligned. The toggle
// swaps the ORIGINAL column for the page scan — the translation always stays
// readable. Blank pages (covers, flyleaves) render the scan only.
//
// Wide (≥720px, the Fold 6 unfolded target): two columns. Narrow (folded):
// the columns stack per paragraph pair, so original and translation stay
// adjacent instead of a screen apart.
//
// When `onParagraphTap` is set (pre-rendered audio published), tapping a
// paragraph starts the player on it; the playing paragraph carries
// data-playing and, when markers are loaded, its text is split into
// data-sent spans with the spoken one marked .book-sent-active.

export interface PlayingParagraph {
  lang: BookLang;
  para: number;
  markers: BookMarkers | null;
  sentIdx: number;
}

function SentenceText({
  text,
  markers,
  sentIdx,
  exact,
}: {
  text: string;
  markers: BookMarkers | null;
  sentIdx: number;
  /** pt markers align the displayed text itself; enm ranges are proportional. */
  exact: boolean;
}) {
  if (!markers || markers.sentences.length === 0) return <>{text}</>;
  const ranges = displaySentenceRanges(markers, text, exact);
  return (
    <>
      {ranges.map(([a, b], i) => (
        <span key={i} data-sent={i} className={i === sentIdx ? "book-sent-active" : undefined}>
          {text.slice(a, b)}
        </span>
      ))}
      {text.slice(ranges[ranges.length - 1]?.[1] ?? 0)}
    </>
  );
}

export default function BookPageSection({
  page,
  imageBase,
  onParagraphTap,
  playing,
}: {
  page: BookPage;
  imageBase: string;
  onParagraphTap?: (lang: BookLang, pageN: number, paraIdx: number) => void;
  playing?: PlayingParagraph | null;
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

  const paraProps = (lang: BookLang, i: number) =>
    onParagraphTap
      ? {
          onClick: () => onParagraphTap(lang, page.n, i),
          "data-playing":
            playing && playing.lang === lang && playing.para === i ? "true" : undefined,
        }
      : {};

  const paraText = (lang: BookLang, i: number, text: string) =>
    playing && playing.lang === lang && playing.para === i ? (
      <SentenceText
        text={text}
        markers={playing.markers}
        sentIdx={playing.sentIdx}
        exact={lang === "pt"}
      />
    ) : (
      text
    );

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
              <p
                key={i}
                lang="pt-BR"
                data-testid="para-translation"
                className={par.cont ? "book-cont" : undefined}
                {...paraProps("pt", i)}
              >
                {paraText("pt", i, par.t)}
              </p>
            ))}
          </div>
        </div>
      ) : (
        <div className="book-cols">
          {page.paragraphs.map((par, i) => (
            <div className="book-pair" key={i}>
              <p
                lang="enm"
                data-testid="para-original"
                className={`book-o${par.cont ? " book-cont" : ""}`}
                {...paraProps("enm", i)}
              >
                {paraText("enm", i, par.o)}
              </p>
              <p
                lang="pt-BR"
                data-testid="para-translation"
                className={`book-t${par.cont ? " book-cont" : ""}`}
                {...paraProps("pt", i)}
              >
                {paraText("pt", i, par.t)}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
