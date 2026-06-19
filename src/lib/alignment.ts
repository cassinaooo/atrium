import { createHash } from "crypto";
import { createServiceClient } from "./supabase";
import { logger } from "./logger";

// Read side of the forced-alignment feature: the content-addressed alignment
// sidecar that the Cloud Run aligner writes next to the audio in the same
// `snippet-audio` bucket. Pure storage + types (no google-auth — that's in
// aligner-client.ts), so the read-through route and the eager-warm hook can import
// this freely. See ALIGNMENT_SERVICE_SPEC.md.

const BUCKET = "snippet-audio";

// Must match services/aligner/aligner/config.py ALIGNER_VERSION. Bumping it (a
// model / normalization / schema change) makes every alignment object miss → the
// route returns 204 and re-requests on demand; the audio cache is untouched. A
// SEGMENTATION change (different sentence offsets) busts automatically via the
// offsetsTag below, so it needs no version bump.
export const ALIGNER_VERSION = 1;

export interface AlignedSentence {
  i: number;
  start: number | null; // seconds; null for a no-word (punctuation-only) sentence
  end: number | null;
  score: number | null;
}

export interface AlignedWord {
  w: string;
  start: number;
  end: number;
  score: number;
}

export interface AlignmentQuality {
  ok: boolean;
  // First sentence index from which to fall back to the estimate (TTS truncation /
  // audio≠text). null when nothing is flagged.
  low_conf_from_index: number | null;
  mean_score: number;
  span_coverage: number;
}

export interface Alignment {
  aligner_version: number;
  audio_sec: number;
  sentences: AlignedSentence[];
  words: AlignedWord[];
  quality: AlignmentQuality;
}

// Short content hash of the sentence partition (the per-sentence char offsets),
// folded into the alignment object key. A re-chunk produces the same spoken text →
// same audio key, but a DIFFERENT alignment (the per-sentence folding depends on
// these offsets); without the tag the stale folding is served and the app silently
// drops to the char estimate (alignedWeights' count guard). MUST match
// services/aligner config.offsets_tag byte-for-byte: comma-joined decimal ints,
// sha256, first 12 hex chars.
export function offsetsTag(offsets: number[]): string {
  const raw = offsets.map((o) => Math.trunc(o)).join(",");
  return createHash("sha256").update(raw).digest("hex").slice(0, 12);
}

// Object path for an audio key's alignment — pinned to the aligner version AND the
// sentence partition (offsetsTag), mirroring services/aligner config.align_object_key.
export function alignObjectKey(audioKey: string, tag: string, version: number = ALIGNER_VERSION): string {
  return `${audioKey}.align.v${version}.${tag}.json`;
}

// Returns the stored alignment for an audio key + its sentence partition, or null on
// a miss / any error (a storage problem must never break the reading view — it falls
// back to the estimate). Alignment JSON is text, so it's safe to read/log (audio
// never is). `offsets` must be the CURRENT partition for this segment so a re-chunk
// misses the stale object and re-aligns.
export async function getStoredAlignment(audioKey: string, offsets: number[]): Promise<Alignment | null> {
  try {
    const db = createServiceClient();
    const { data, error } = await db.storage.from(BUCKET).download(alignObjectKey(audioKey, offsetsTag(offsets)));
    if (error || !data) return null;
    const text = await data.text();
    return JSON.parse(text) as Alignment;
  } catch (err) {
    logger.warn("alignment.read_failed", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
