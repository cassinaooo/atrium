import type { QueueTrack } from "./snippet-audio";

export interface PlayerPosition {
  title: string;
  current: number; // 1-based
  total: number;
}

// Resolve the now-playing position for the status line. For a paragraph queue
// (tracks tagged with a groupId/segmentIndex) the total is the number of
// paragraphs in that snippet and `current` is the playing paragraph (1-based).
// For any other queue it's just track index / length.
export function currentPosition(
  tracks: QueueTrack[],
  index: number
): PlayerPosition | null {
  const t = tracks[index];
  if (!t) return null;
  if (t.groupId != null && t.segmentIndex != null) {
    const total = tracks.filter((x) => x.groupId === t.groupId).length;
    return { title: t.title, current: t.segmentIndex + 1, total };
  }
  return { title: t.title, current: index + 1, total: tracks.length };
}

// Format the player status line: `{title} - {current}/{total}`, e.g.
//   "No, Artificial Intelligence Is Not Conscious - 10/19"
// If the title is longer than maxTitleLen the ellipsis goes BEFORE the dash
// (the counter is never truncated). Used for non-visual contexts (aria-label,
// lock-screen metadata); the MiniPlayer also truncates the title via CSS so the
// counter stays visible at any width.
export function formatPlayerStatus(
  pos: PlayerPosition,
  maxTitleLen = 60
): string {
  const title =
    pos.title.length > maxTitleLen
      ? pos.title.slice(0, maxTitleLen).trimEnd() + "…"
      : pos.title;
  return `${title} - ${pos.current}/${pos.total}`;
}
