// Pure cursor/selection math for the passage editor's action dock.
//
// The editor is a plain <textarea> (single source of truth — what you select is
// exactly what you see), so every dock action reduces to "given the current
// value + selection range, produce the next selection range". Keeping that math
// here makes it unit-testable without a DOM and keeps SnippetEditor declarative.
//
// Sentence boundaries reuse `sentenceRanges` (the SAME splitter the reading view
// uses) so "next sentence" in the editor lands where the reader would later hear
// a sentence start. Paragraph boundaries are blank-line gaps (the markdown
// paragraph rule, mirrored from plan-reading.ts).

import { sentenceRanges } from "./sentence-split";

export interface Sel {
  start: number;
  end: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

const dedupeSorted = (offsets: number[]): number[] =>
  [...new Set(offsets)].sort((a, b) => a - b);

// Ascending list of sentence-start offsets, always bracketed by 0 and the text
// length so navigation has a first/last stop. Trailing whitespace folds into the
// preceding sentence (sentenceRanges' contract), so each interior boundary sits
// on the first real character of a sentence.
export function sentenceBoundaries(text: string): number[] {
  const starts = sentenceRanges(text).map((r) => r.start);
  return dedupeSorted([0, ...starts, text.length]);
}

// Ascending list of paragraph-start offsets (markdown paragraphs are separated
// by a blank line), bracketed by 0 and the text length.
export function paragraphBoundaries(text: string): number[] {
  const bounds = [0, text.length];
  // A blank-line gap; swallow any further blank lines so the boundary lands on
  // the first character of the next non-empty paragraph.
  const re = /\n[ \t]*\n[ \t\r\n]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    bounds.push(m.index + m[0].length);
    if (m.index === re.lastIndex) re.lastIndex++; // guard against a zero-width match
  }
  return dedupeSorted(bounds);
}

// Move the caret (collapsed selection) or extend the selection to the next/prev
// boundary. With nothing selected this is "move cursor to"; with a selection it
// extends the leading edge (prev) or trailing edge (next), anchoring the other.
export function extendToBoundary(boundaries: number[], sel: Sel, dir: "next" | "prev"): Sel {
  const collapsed = sel.start === sel.end;
  if (dir === "next") {
    const ref = sel.end;
    const target = boundaries.find((b) => b > ref) ?? boundaries[boundaries.length - 1] ?? ref;
    return collapsed ? { start: target, end: target } : { start: sel.start, end: target };
  }
  // prev: largest boundary strictly left of the leading edge.
  const ref = sel.start;
  let target = 0;
  for (const b of boundaries) {
    if (b < ref) target = b;
    else break;
  }
  return collapsed ? { start: target, end: target } : { start: target, end: sel.end };
}

// Jump to the very first / last marker (document start / end). Move when nothing
// is selected, extend to that edge when something is.
export function extendToDocEdge(textLength: number, sel: Sel, edge: "first" | "last"): Sel {
  const collapsed = sel.start === sel.end;
  if (edge === "first") return collapsed ? { start: 0, end: 0 } : { start: 0, end: sel.end };
  return collapsed
    ? { start: textLength, end: textLength }
    : { start: sel.start, end: textLength };
}

// The sentence range containing the caret — the implicit target for copy / cut /
// delete when the user hasn't selected anything. Returns the whole document for
// empty/whitespace-only text (nothing finer to act on).
export function currentSentence(text: string, caret: number): Sel {
  const ranges = sentenceRanges(text);
  if (!ranges.length) return { start: 0, end: text.length };
  const c = clamp(caret, 0, text.length);
  for (const r of ranges) {
    if (c >= r.start && c < r.end) return { start: r.start, end: r.end };
  }
  const last = ranges[ranges.length - 1];
  return { start: last.start, end: last.end };
}
