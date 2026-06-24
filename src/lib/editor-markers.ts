// Presentation-only break markers for the passage editor.
//
// The CANONICAL text (what we save / undo / act on) has no markers. For display
// we DECORATE it: insert ▪ at each interior sentence start and ¶ at each
// paragraph end, then render those glyphs in bronze in a backdrop layer behind a
// transparent textarea (the standard "highlight-within-textarea" technique). The
// markers ARE real characters in the textarea (so they're selectable and the two
// layers wrap identically), but they're stripped before anything touches content.
//
// Because we colour ONLY the single marker glyphs — which sit at whitespace /
// sentence boundaries — and never tokenise the prose, the two layers can't drift
// the way the old Prism overlay did (that split long words into spans).
//
// `decorate` also returns a canonical→decorated offset map so the editor can keep
// the caret/selection correct across re-decoration on every edit.

import { sentenceRanges } from "./sentence-split";

export const SENTENCE_MARK = "▪";
export const PARAGRAPH_MARK = "¶";
// A non-breaking space placed AFTER ▪ so the marker isn't glued to the next
// sentence's first character (the space before ▪ is the canonical inter-sentence
// space, so we never double it). NBSP keeps the marker attached to its sentence
// when the line wraps, and — being adjacent to ▪ — is unambiguously strippable.
export const PRESENTATION_SPACE = " ";
// A sentence marker (plus its trailing presentation space) or a paragraph marker.
const STRIP_RE = /▪ ?|¶/g;
const GLYPH_RE = /[▪¶]/g;

// Strip the presentation decoration → canonical text. (Any literal ▪/¶ a user
// types is treated as a marker too — an accepted edge for two rare glyphs.)
export function stripMarkers(s: string): string {
  return s.replace(STRIP_RE, "");
}

// Canonical offset for a decorated offset: how many non-marker chars precede it.
export function toCanonicalOffset(decorated: string, decoratedOffset: number): number {
  return stripMarkers(decorated.slice(0, decoratedOffset)).length;
}

export interface Decorated {
  text: string; // canonical with markers inserted (what the textarea shows)
  map: number[]; // map[i] = decorated offset of canonical offset i (len = canonical.length + 1)
}

// Paragraph spans (content only, excluding the blank-line separators), as
// [start, end) canonical offsets. Mirrors the markdown blank-line paragraph rule.
function paragraphSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const gap = /\n[ \t]*\n[ \t\r\n]*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = gap.exec(text)) !== null) {
    spans.push({ start: last, end: m.index });
    last = gap.lastIndex;
    if (m.index === gap.lastIndex) gap.lastIndex++;
  }
  spans.push({ start: last, end: text.length });
  return spans;
}

export function decorate(canonical: string): Decorated {
  // canonical offset -> marker string to insert BEFORE that offset.
  const inserts = new Map<number, string>();
  const add = (at: number, mark: string) => inserts.set(at, (inserts.get(at) ?? "") + mark);

  for (const p of paragraphSpans(canonical)) {
    const slice = canonical.slice(p.start, p.end);
    if (!slice.trim()) continue;
    // ▪ + a presentation space at each interior sentence start (so the marker
    // never glues to the next sentence's first character).
    const ranges = sentenceRanges(slice);
    for (let i = 1; i < ranges.length; i++)
      add(p.start + ranges[i].start, SENTENCE_MARK + PRESENTATION_SPACE);
    // ¶ after the paragraph's last non-space char.
    add(p.start + slice.replace(/\s+$/, "").length, PARAGRAPH_MARK);
  }

  let text = "";
  const map: number[] = new Array(canonical.length + 1);
  for (let i = 0; i <= canonical.length; i++) {
    const ins = inserts.get(i);
    if (ins) text += ins; // marker goes before the canonical char at i
    map[i] = text.length; // canonical offset i → just after any marker, at the char
    if (i < canonical.length) text += canonical[i];
  }
  return { text, map };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Decorated text → backdrop HTML: prose escaped as-is, markers wrapped in a bronze
// span. (The markers aren't touched by HTML-escaping, so escape-then-wrap is safe.)
export function renderMarkerHtml(decorated: string): string {
  return escapeHtml(decorated)
    .replace(GLYPH_RE, (m) => `<span class="editor-mark">${m}</span>`);
}
