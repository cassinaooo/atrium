import { markdownToSpeakableText } from "./speakable-text";
import { chunkRanges, spokenWeight, estimateSeconds } from "./sentence-split";

// THE single pass that turns reading markdown into the units everything downstream
// uses — replacing the old two-pass design (segmentMarkdown's marked-blocks for TTS
// + planSegment's newline-blocks for sentences, which had to agree). One source of
// truth, computed once server-side. See [pipeline] for the rationale.
//
// Two units:
//   SEGMENT  = a paragraph (blank-line split). The TTS clip / alignment job / audio
//              track / `?seg=N` / rendered block. NOT coalesced — a short paragraph
//              is its own clip (warm-ahead hides the per-clip TTFA); we only SPLIT a
//              paragraph that would exceed the TTS-safe cap.
//   CHUNK    = a sentence (Intl.Segmenter), with sub-floor sentences merged
//              (`chunkRanges`). The highlightable / tap-to-seek unit (one
//              `<span data-sentence=k>`), folded by the aligner via `offsets`.
//
// Deliberately simple (no marked.lexer, no "drop non-spoken" filter, no tiny-block
// special case): an `<hr>` / footnote-only paragraph yields empty spoken → no chunks
// → dropped for free, and a lone footnote ref `[5]` is just a 1-token sentence that
// the short-sentence merge folds into a neighbour.

// A paragraph over this estimated spoken length is SPLIT into ≤cap segments at chunk
// (sentence) boundaries. Lowered 180→90 (2026-06-22): the marker channel can't show a
// clip's timestamps until its audio finishes synthesizing (the tee aligns at synth-END),
// so a single 110–145s paragraph left the reader ~40–60s on the estimate before markers
// landed. 90s halves that worst case (a 145s paragraph → 2 balanced ~73s pieces; the
// first piece's markers land while the second synthesizes) and keeps each clip comfortably
// inside the TTS truncation limit + the aligner's RAM/RTF budget. Shorter (<90s) paragraphs
// are untouched. Lower further (e.g. 60) for faster first-markers at the cost of more clips.
const MAX_SEGMENT_SECONDS = 90;

export interface ReadingSegment {
  raw: string; // markdown for rendering (a plain-text slice for a split piece)
  spoken: string; // the exact transcript spoken by TTS AND aligned against
  // Per-chunk, aligned 1:1: char offset of each chunk's start in `spoken`
  // (offsets[0] === 0), its whitespace-word count (client span placement), and its
  // spoken-length weight (the estimate).
  offsets: number[];
  wordCounts: number[];
  weights: number[];
}

function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

interface Chunked {
  offsets: number[];
  wordCounts: number[];
  weights: number[];
  seconds: number[];
  count: number;
}

// Split a spoken string into chunks (sentences, sub-floor ones merged).
function chunkSpoken(spoken: string): Chunked {
  const ranges = chunkRanges(spoken);
  return {
    offsets: ranges.map((r) => r.start),
    wordCounts: ranges.map((r) => wordCount(r.text)),
    weights: ranges.map((r) => spokenWeight(r.text)),
    seconds: ranges.map((r) => estimateSeconds(r.text)),
    count: ranges.length,
  };
}

export function planReading(markdown: string): ReadingSegment[] {
  if (!markdown || !markdown.trim()) return [];
  const out: ReadingSegment[] = [];

  // Paragraphs = blank-line-separated blocks (the markdown paragraph rule). A single
  // `\n` is a soft wrap WITHIN a paragraph, so we don't split on it.
  for (const block of markdown.replace(/\r\n/g, "\n").split(/\n[ \t]*\n+/)) {
    const raw = block.trim();
    if (!raw) continue;
    const spoken = markdownToSpeakableText(raw);
    if (!spoken.trim()) continue; // hr / non-spoken block → no sentences → dropped

    const c = chunkSpoken(spoken);
    if (c.count === 0) continue;

    const total = c.seconds.reduce((a, b) => a + b, 0);
    if (total <= MAX_SEGMENT_SECONDS) {
      out.push({ raw, spoken, offsets: c.offsets, wordCounts: c.wordCounts, weights: c.weights });
      continue;
    }

    // Over the cap: split into the FEWEST whole-chunk pieces of roughly EQUAL length
    // (not greedy-fill, which leaves a tiny tail). N = ceil(total/cap) pieces; fill
    // each toward target = total/N but NEVER exceed the cap (so cutting near target
    // keeps pieces balanced, and the cap check guarantees ≤ cap even when a chunk
    // would overshoot). A single chunk over the cap can't be split → its own piece.
    const N = Math.max(1, Math.ceil(total / MAX_SEGMENT_SECONDS));
    const target = total / N;
    const startOf = (idx: number) => c.offsets[idx];
    const endOf = (idx: number) => (idx < c.count ? c.offsets[idx] : spoken.length);
    let i = 0;
    while (i < c.count) {
      let j = i;
      let sec = 0;
      while (j < c.count) {
        const sj = c.seconds[j];
        if (j > i && (sec + sj > MAX_SEGMENT_SECONDS || sec >= target)) break;
        sec += sj;
        j++;
      }
      const slice = spoken.slice(startOf(i), endOf(j)).trim();
      const sub = chunkSpoken(slice); // rebase offsets to 0 for this piece
      out.push({ raw: slice, spoken: slice, offsets: sub.offsets, wordCounts: sub.wordCounts, weights: sub.weights });
      i = j;
    }
  }

  return out;
}
