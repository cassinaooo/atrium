import type { Snippet } from "./snippets-db";
import { withBase } from "./base-path";
import { clipVersion } from "./clip-version";
import { DEFAULT_SLOT } from "./tts-config";

// `&voice=` suffix for a TTS URL — carries the voice SLOT ('male'/'female'), emitted
// ONLY for a non-default slot, so default-slot URLs stay byte-identical to before (no
// browser-cache churn). The route resolves an absent ?voice to the default slot and
// maps (server-side per-user model, slot) → the concrete voiceName; the different query
// string makes the browser cache each slot's clip separately.
export function voiceParam(voice?: string): string {
  return voice && voice !== DEFAULT_SLOT ? `&voice=${encodeURIComponent(voice)}` : "";
}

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
  // When set, the audio engine fetches this clip with POST and this JSON body
  // instead of a plain GET. Used by the refine-stream preview tracks: the spoken
  // text rides the body so the (content-addressed) preview route can synthesize
  // on a cache miss — a plain GET can't reverse the audio hash back to text.
  body?: string;
}

// Build the TTS audio URL. The version token is the spoken-text content hash
// (computed server-side) so the URL changes when the content does. Pass
// `{ seg }` to address one paragraph of the snippet.
export function snippetAudioUrl(
  id: string,
  audioVersion: string,
  opts?: { seg?: number; voice?: string }
): string {
  let url = withBase(`/api/snippets/${id}/tts?v=${audioVersion}`);
  if (opts?.seg != null) url += `&seg=${opts.seg}`;
  return url + voiceParam(opts?.voice);
}

// In-tab audio URL for a SHARED snippet (played from the "Shared with me" tab
// before accepting). Mirrors snippetAudioUrl but targets the share-scoped TTS
// route; the version token still makes it browser-cacheable + content-matched.
export function sharedSnippetAudioUrl(shareId: string, audioVersion: string, voice?: string): string {
  return withBase(`/api/shares/${shareId}/tts?v=${audioVersion}`) + voiceParam(voice);
}

// Whether a queue track belongs to a given snippet/passage. Both a saved passage's
// paragraph queue AND its live refine-stream preview tracks carry groupId === snippetId
// (see previewSegmentTrack), so this is a single equality. The docked player uses it
// to scope itself to the passage on screen (it must NOT keep showing passage A's
// player while you're reading passage B).
export function passageOwnsTrack(groupId: string | undefined, snippetId: string): boolean {
  return groupId != null && groupId === snippetId;
}

export function snippetToTrack(
  s: Pick<Snippet, "id" | "title"> & { audioVersion?: string }
): QueueTrack {
  return {
    id: s.id,
    title: s.title || "Untitled passage",
    url: snippetAudioUrl(s.id, s.audioVersion ?? ""),
  };
}

// Build a per-paragraph queue for one snippet. `segments[i].audioVersion` is the
// content hash of paragraph i's spoken text (computed server-side). Each track
// is tagged with groupId (the snippet) + segmentIndex (the paragraph) for
// highlight mapping, and carries the SNIPPET title (not "Paragraph N") so the
// player status reads "{title} - {current}/{total}" (see currentPosition).
export function segmentTracks(
  snippetId: string,
  snippetTitle: string,
  segments: { audioVersion: string }[],
  voice?: string
): QueueTrack[] {
  const title = snippetTitle || "Untitled passage";
  return segments.map((seg, i) => ({
    id: `${snippetId}#${i}`,
    title,
    url: snippetAudioUrl(snippetId, seg.audioVersion, { seg: i, voice }),
    groupId: snippetId,
    segmentIndex: i,
  }));
}

// One paragraph track for the LIVE refine stream, before the refined text is saved.
// The audio is content-addressed in the SAME cache the post-promote snippet route
// hits (`audioCacheKey(spoken)` === the route's `clipKey`), so warmed clips carry
// straight over with no re-synth. The URL is content-stable (`v` = browser clip
// hash) so the engine's warmed-set + in-order-append retry behave; the spoken text
// rides the POST `body` so the preview route can stream synth-on-miss. `groupId` is
// the snippet so paragraph highlight, `passageOwnsTrack`, and the handoff all work.
export function previewSegmentTrack(
  snippetId: string,
  snippetTitle: string,
  segIndex: number,
  spoken: string,
  voice?: string
): QueueTrack {
  return {
    id: `${snippetId}#preview-${segIndex}`,
    title: snippetTitle || "Untitled passage",
    url: withBase(`/api/tts/preview?stream=1&v=${clipVersion(spoken)}`) + voiceParam(voice),
    groupId: snippetId,
    segmentIndex: segIndex,
    body: JSON.stringify({ text: spoken }),
  };
}
