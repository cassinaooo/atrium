import { chunkRanges, spokenWeight, estimateSeconds, TINY_BLOCK_SECONDS } from "./sentence-split";

// THE single source of truth for how a paragraph's spoken text splits into
// sentences (spec §1/§8). It runs ONCE, server-side, over the spoken text, and its
// output drives BOTH consumers so they can never drift:
//
//   - the ALIGNER folds words → sentences by `offsets` (char offsets into the
//     spoken text it aligns the audio to), and
//   - the reading view places <span data-sentence=k> by `wordCounts` (how many
//     whitespace-words each sentence has) — word counts are substrate-independent,
//     so the client applies them to the rendered DOM without re-segmenting and
//     without char-offset mapping (see wrap-sentences.ts).
//
// `weights` (spoken-length per sentence) also comes from here, so the estimate and
// the spans agree too. No DOM, no marked — pure, runs in any route, headless-testable.
//
// Segmentation == the reading view's prior behavior: blocks are the spoken text's
// NEWLINE-separated lines (markdownToSpeakableText emits one `\n` per block
// boundary), and per block a too-short leaf (a footnote ref) folds into the
// previous sentence, otherwise `chunkRanges` (the short-sentence merge) splits it.

export interface SegmentPlan {
  offsets: number[]; // char offset of each sentence's start in speechText; offsets[0] === 0
  wordCounts: number[]; // whitespace-word count per sentence, 1:1 with offsets
  weights: number[]; // spoken-length weight per sentence, 1:1 with offsets
}

function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

export function planSegment(speechText: string): SegmentPlan {
  const offsets: number[] = [];
  const wordCounts: number[] = [];
  const weights: number[] = [];
  let globalIndex = 0;
  let lastIndex = -1; // last assigned sentence index (for folding a tiny block in)
  let pos = 0;

  for (const line of speechText.split("\n")) {
    const blockStart = pos;
    pos += line.length + 1; // + the consumed "\n"
    if (!line.trim()) continue;

    // Too short to be its own sentence, and there's a previous one to fold into —
    // its words + weight join that sentence (no new index).
    if (estimateSeconds(line) < TINY_BLOCK_SECONDS && lastIndex >= 0) {
      weights[lastIndex] += spokenWeight(line);
      wordCounts[lastIndex] += wordCount(line);
      continue;
    }

    const ranges = chunkRanges(line);
    if (ranges.length === 0) continue;
    for (const r of ranges) {
      offsets.push(blockStart + r.start);
      weights.push(spokenWeight(r.text));
      wordCounts.push(wordCount(r.text));
      lastIndex = globalIndex++;
    }
  }

  return { offsets, wordCounts, weights };
}
