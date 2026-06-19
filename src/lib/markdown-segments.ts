import { marked } from "marked";
import { markdownToSpeakableText } from "./speakable-text";
import { estimateSeconds } from "./sentence-split";

// Paragraph-level size band (text-only estimate). A paragraph shorter than MIN is
// concatenated into a neighbour (so we don't get tiny one-line clips / seek units);
// merging never pushes a paragraph past MAX (~2 min) so clips stay streamable and
// seek stays reasonably granular. Mirrors the sentence chunk floor, one level up.
const MIN_PARAGRAPH_SECONDS = 30;
const MAX_PARAGRAPH_SECONDS = 120;

// Split a snippet's markdown into top-level blocks for paragraph-by-paragraph
// playback + highlighting. Uses marked's lexer (NOT a naive \n\n split) so a
// list or blockquote stays ONE block. Each segment carries its source markdown
// (`raw`, for rendering) and its plain `spoken` text (for TTS). Segments with no
// spoken text (horizontal rules, blank space) are dropped, so the rendered
// blocks, the audio tracks, and the cache keys all align 1:1 by index.
//
// Isomorphic (marked + regex, no server-only deps): the view page renders each
// segment, the TTS route synthesizes segment N, and both agree because they call
// this same function.

export interface MarkdownSegment {
  raw: string;
  spoken: string;
}

// Internal: carry the token type through coalescing. Only `paragraph` segments are
// merge candidates — headings, lists, blockquotes, code, etc. are structural ANCHORS
// kept as their own segment (so section headings stay navigable) AND they break a
// merge run (paragraphs never merge ACROSS a heading).
interface TypedSegment extends MarkdownSegment {
  mergeable: boolean;
}

export function segmentMarkdown(body: string): MarkdownSegment[] {
  if (!body || !body.trim()) return [];
  const segments: TypedSegment[] = [];
  for (const token of marked.lexer(body)) {
    const raw = token.raw;
    if (!raw || !raw.trim()) continue; // skip "space" tokens
    const spoken = markdownToSpeakableText(raw);
    if (!spoken.trim()) continue; // skip hr / non-spoken blocks (incl. footnote-only)
    segments.push({ raw, spoken, mergeable: token.type === "paragraph" });
  }
  return coalesceShortSegments(segments).map(({ raw, spoken }) => ({ raw, spoken }));
}

function mergeSegments(a: TypedSegment, b: TypedSegment): TypedSegment {
  // Join with a blank line so the rendered HTML keeps BOTH paragraph breaks (the
  // merge is for audio/seek-unit size; the reading view still shows the paragraphs).
  return { raw: `${a.raw}\n\n${b.raw}`, spoken: `${a.spoken}\n\n${b.spoken}`, mergeable: true };
}

// Concatenate PARAGRAPHS shorter than MIN into a neighbouring paragraph, capped at
// MAX. TWO passes so neither a short head nor a short tail is stranded:
//   1) forward  — a short paragraph ABSORBS the following paragraph(s);
//   2) backward — a still-short paragraph (cap-blocked, or the tail) attaches to its
//      PREVIOUS paragraph.
// Only paragraph↔paragraph merges (a heading/list between two short paragraphs keeps
// them apart). The MAX cap means two long paragraphs never merge, and a short
// paragraph wedged between two near-cap ones simply stays short — the only
// "leftover", and an acceptable one (merging would exceed ~2 min).
function coalesceShortSegments(segments: TypedSegment[]): TypedSegment[] {
  if (segments.length <= 1) return segments;
  const sec = (s: TypedSegment) => estimateSeconds(s.spoken);
  const canMerge = (a: TypedSegment, b: TypedSegment) =>
    a.mergeable && b.mergeable && sec(a) + sec(b) <= MAX_PARAGRAPH_SECONDS;

  // Pass 1 — forward: the accumulator absorbs the next while it's still short + fits.
  const fwd: TypedSegment[] = [];
  for (const seg of segments) {
    const last = fwd[fwd.length - 1];
    if (last && sec(last) < MIN_PARAGRAPH_SECONDS && canMerge(last, seg)) {
      fwd[fwd.length - 1] = mergeSegments(last, seg);
    } else {
      fwd.push(seg);
    }
  }

  // Pass 2 — backward: a short paragraph attaches to its PREVIOUS paragraph if it fits.
  const out: TypedSegment[] = [];
  for (const seg of fwd) {
    const prev = out[out.length - 1];
    if (prev && sec(seg) < MIN_PARAGRAPH_SECONDS && canMerge(prev, seg)) {
      out[out.length - 1] = mergeSegments(prev, seg);
    } else {
      out.push(seg);
    }
  }
  return out;
}
