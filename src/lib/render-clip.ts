import { planReading, type ReadingSegment } from "./plan-reading";
import { readingMarkdown } from "./reading-markdown";
import { audioCacheKey } from "./audio-cache";
import { DEFAULT_VOICE, TTS_MODEL } from "./tts-config";
import { alignObjectKey, offsetsTag } from "./alignment";

// ONE identity for a single paragraph clip, computed once at the "render" stage and
// passed down the layered pipeline (render-audio → align-render → the marker stream),
// so every layer keys off the SAME values instead of re-deriving them inline.
//
// Replaces the planReading + audioCacheKey + alignObjectKey trio that the /tts and
// /align routes each computed by hand (and could drift). Two keys:
//   clipKey  = audioCacheKey(spoken, voice, model) — drives the fMP4 audio cache AND
//              the 16 kHz PCM aligner-input artifact (keyed by clipKey).
//   alignKey = clipKey + alignerVersion + offsetsTag(offsets) — the alignment object
//              key, re-chunk-aware via the offsets tag.
// PURE + server-safe (no I/O): the storage seams (audio-cache, alignment) do the reads.

export interface RenderedClip {
  seg: number;
  spoken: string; // the exact transcript TTS speaks AND the aligner aligns against
  offsets: number[]; // per-chunk (sentence) char offset in `spoken` (offsets[0] === 0)
  wordCounts: number[];
  weights: number[]; // char-estimate per-sentence weights (the estimate floor)
  clipKey: string;
  alignKey: string;
}

// Minimal snippet shape needed to render — matches readingMarkdown's contract so the
// snippet row, a share payload, or a draft all satisfy it.
type ClipSnippet = { body_markdown: string; refined_markdown?: string | null };

function toClip(s: ReadingSegment, seg: number, voice: string): RenderedClip {
  const clipKey = audioCacheKey(s.spoken, voice, TTS_MODEL);
  return {
    seg,
    spoken: s.spoken,
    offsets: s.offsets,
    wordCounts: s.wordCounts,
    weights: s.weights,
    clipKey,
    alignKey: alignObjectKey(clipKey, offsetsTag(s.offsets)),
  };
}

// All paragraph clips for a snippet, with their identities (single planReading pass).
// `voice` folds into the clipKey (== audio cache key), so a non-default voice keys to
// its own clips; defaults to DEFAULT_VOICE for callers that don't care about voice.
export function renderClips(snippet: ClipSnippet, voice: string = DEFAULT_VOICE): RenderedClip[] {
  return planReading(readingMarkdown(snippet)).map((s, seg) => toClip(s, seg, voice));
}

// One paragraph clip by index, or null when `seg` is out of range (single planReading
// pass). The routes use the null to return a 400 "No such segment". `voice` folds into
// the clipKey so the /tts audio + /align + /clip/markers agree on the SAME clip.
export function renderClip(snippet: ClipSnippet, seg: number, voice: string = DEFAULT_VOICE): RenderedClip | null {
  if (!Number.isInteger(seg) || seg < 0) return null;
  const segments = planReading(readingMarkdown(snippet));
  if (seg >= segments.length) return null;
  return toClip(segments[seg], seg, voice);
}
