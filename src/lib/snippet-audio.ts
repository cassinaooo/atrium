import type { Snippet } from "./snippets-db";

// A single item in the play queue. `url` is the content-addressed TTS endpoint
// (?v=<hash>) so the browser caches it immutably. Client-safe (no server deps).
export interface QueueTrack {
  id: string;
  title: string;
  url: string;
}

// Build the TTS audio URL for a snippet. The version token is the spoken-text
// content hash (computed server-side, attached to snippets by GET /api/snippets)
// so the URL changes when the snippet's content does.
export function snippetAudioUrl(id: string, audioVersion: string): string {
  return `/api/snippets/${id}/tts?v=${audioVersion}`;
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
