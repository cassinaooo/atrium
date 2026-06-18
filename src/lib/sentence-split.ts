// Sentence segmentation for spoken-sentence highlighting.
//
// We only have PER-PARAGRAPH audio timing (the Gemini TTS engine returns audio
// with no word/sentence timestamps — verified against the Vertex generateContent
// API, which yields audio-only parts). So the active sentence is ESTIMATED:
// split a paragraph into sentences, weight each by its length, and map the
// paragraph's playback progress onto those weights. Pure + isomorphic (uses the
// Intl.Segmenter global when present, a regex fallback otherwise) so it is shared
// by the DOM wrapper and unit-tested without a browser.

export interface SentenceRange {
  start: number; // inclusive char offset into the source text
  end: number; // exclusive char offset
  text: string; // source.slice(start, end) — includes trailing whitespace
}

// Contiguous ranges covering the WHOLE string (every char belongs to exactly one
// range), so a DOM wrapper can re-slice text nodes without dropping characters.
// Returns [] for empty/whitespace-only input.
export function sentenceRanges(text: string): SentenceRange[] {
  if (!text || !text.trim()) return [];

  const raw: SentenceRange[] = [];
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    const seg = new Seg(undefined, { granularity: "sentence" });
    for (const part of seg.segment(text) as Iterable<{ segment: string; index: number }>) {
      raw.push({ start: part.index, end: part.index + part.segment.length, text: part.segment });
    }
  } else {
    // Fallback: a sentence runs up to and including its terminal punctuation
    // (plus any closing quotes/brackets and trailing whitespace), or to EOS.
    const re = /[^.!?]*[.!?]+[)\]'"”’]*\s*|[^.!?]+$/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === "") {
        re.lastIndex++;
        continue;
      }
      raw.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
  }

  // Merge whitespace-only segments into a neighbour so each range is a real
  // sentence (Intl.Segmenter normally folds trailing space in already; this
  // guards leading space and the regex path).
  const merged: SentenceRange[] = [];
  for (const r of raw) {
    if (!r.text.trim() && merged.length) {
      const prev = merged[merged.length - 1];
      prev.end = r.end;
      prev.text = text.slice(prev.start, prev.end);
    } else {
      merged.push({ ...r });
    }
  }
  // A leading whitespace-only range (nothing before it to merge into) folds
  // forward into the next real sentence.
  if (merged.length > 1 && !merged[0].text.trim()) {
    merged[1].start = merged[0].start;
    merged[1].text = text.slice(merged[1].start, merged[1].end);
    merged.shift();
  }
  // A leading bare section LABEL ("32.", "10)", "5") that the segmenter split off
  // as its own "sentence" — fold it into the following sentence so the first real
  // sentence isn't a phantom 1-token segment sitting at fraction ~0 (which made
  // tapping the first visible line land at the very start / highlight the number).
  if (merged.length > 1 && /^\d+[.)]?$/.test(merged[0].text.trim())) {
    merged[1].start = merged[0].start;
    merged[1].text = text.slice(merged[1].start, merged[1].end);
    merged.shift();
  }
  return merged;
}

// Trimmed, non-empty sentence strings (for display/inspection).
export function splitSentences(text: string): string[] {
  return sentenceRanges(text)
    .map((r) => r.text.trim())
    .filter(Boolean);
}

// Approximate SPOKEN length of a fragment, in the same "chars-per-second" unit the
// duration estimate uses (so sum(weights)/CHARS_PER_SEC ≈ real seconds, and each
// sentence's fraction tracks SPEECH, not raw characters). Raw char length badly
// under-counts number/date-heavy or pause-heavy prose — a digit speaks as several
// syllables ("1962" → "nineteen sixty-two"), and punctuation adds silence — which
// read a clip's length at ~half the truth and landed late-sentence seeks mid-clip.
// Cheap + pure; the fuller syllable model is a later upgrade (see the research).
const DIGIT_EXTRA = 4; // a digit already counts as 1 char; +4 ⇒ ~5 spoken chars/digit
const PAUSE_MINOR = 4; // , ; : — ~0.27s of silence × CHARS_PER_SEC
const PAUSE_END = 9; //   . ! ? — ~0.6s end-of-sentence silence
const PAUSE_DASH = 3; // — – em/en dash
export function spokenWeight(text: string): number {
  const t = text.trim();
  if (!t) return 1;
  let w = t.length;
  w += (t.match(/\d/g) ?? []).length * DIGIT_EXTRA;
  w += (t.match(/[,;:]/g) ?? []).length * PAUSE_MINOR;
  w += (t.match(/[.!?]/g) ?? []).length * PAUSE_END;
  w += (t.match(/[—–]/g) ?? []).length * PAUSE_DASH;
  return Math.max(1, Math.round(w));
}

// One weight per range (aligned 1:1 with sentenceRanges / the wrapped spans),
// proportional to SPOKEN length. Min 1 so a terse sentence still gets airtime.
export function sentenceWeights(text: string): number[] {
  return sentenceRanges(text).map((r) => spokenWeight(r.text));
}

// The playback FRACTION (0..1 within a paragraph) at which each sentence begins,
// aligned 1:1 with the weights/spans. The inverse of activeSentence: sentence k
// starts once the cumulative weight reaches its left edge. Drives both sentence-
// level seeking (click a sentence → seek to its start time = frac × clipDuration)
// and the player's scrubber snap points.
export function sentenceStartFractions(weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    out.push(Math.min(1, Math.max(0, acc / total)));
    acc += weights[i];
  }
  return out;
}

// Start fraction of a single sentence (index clamped into range). 0 for empty input.
export function sentenceStartFraction(weights: number[], index: number): number {
  const n = weights.length;
  if (n === 0) return 0;
  const i = Math.min(Math.max(0, Math.floor(index)), n - 1);
  return sentenceStartFractions(weights)[i];
}

// Map playback progress (0..1 within a paragraph) onto its sentence weights:
// which sentence is being spoken, and how far through it we are. The fraction
// drives continuous scroll interpolation between consecutive sentences.
export function activeSentence(
  weights: number[],
  progress: number
): { index: number; fraction: number } {
  const n = weights.length;
  if (n === 0) return { index: 0, fraction: 0 };
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const p = Math.min(1, Math.max(0, progress));
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const frac = weights[i] / total;
    if (p < acc + frac || i === n - 1) {
      const f = frac > 0 ? (p - acc) / frac : 0;
      return { index: i, fraction: Math.min(1, Math.max(0, f)) };
    }
    acc += frac;
  }
  return { index: n - 1, fraction: 1 };
}
