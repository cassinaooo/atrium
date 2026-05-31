import type { Snippet } from "./snippets-db";

// A single item in the play queue. `url` is the content-addressed TTS endpoint
// (?v=<hash>) so the browser caches it immutably. Client-safe (no server deps).
export interface QueueTrack {
  id: string;
  title: string;
  url: string;
  // For paragraph queues: which snippet these tracks belong to, and the
  // paragraph index — the view uses these to highlight the playing paragraph.
  groupId?: string;
  segmentIndex?: number;
}

// Build the TTS audio URL. The version token is the spoken-text content hash
// (computed server-side) so the URL changes when the content does. Pass
// `{ seg }` to address one paragraph of the snippet.
export function snippetAudioUrl(id: string, audioVersion: string, opts?: { seg?: number }): string {
  const base = `/api/snippets/${id}/tts?v=${audioVersion}`;
  return opts?.seg != null ? `${base}&seg=${opts.seg}` : base;
}

export function snippetToTrack(
  s: Pick<Snippet, "id" | "title"> & { audioVersion?: string }
): QueueTrack {
  return {
    id: s.id,
    title: s.title || "Untitled snippet",
    url: snippetAudioUrl(s.id, s.audioVersion ?? ""),
  };
}

// Build a per-paragraph queue for one snippet. `segments[i].audioVersion` is the
// content hash of paragraph i's spoken text (computed server-side). Each track
// is tagged with groupId (the snippet) + segmentIndex (the paragraph) for
// highlight mapping.
export function segmentTracks(
  snippetId: string,
  segments: { audioVersion: string; label?: string }[]
): QueueTrack[] {
  return segments.map((seg, i) => ({
    id: `${snippetId}#${i}`,
    title: seg.label ?? `Paragraph ${i + 1}`,
    url: snippetAudioUrl(snippetId, seg.audioVersion, { seg: i }),
    groupId: snippetId,
    segmentIndex: i,
  }));
}
