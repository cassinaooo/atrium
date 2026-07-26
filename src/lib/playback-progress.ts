// Per-snippet "continue where you left off" — the last sentence we ACTUALLY
// played audio for, persisted so the reading view can offer a Continue affordance
// on a later visit.
//
// Device-local (localStorage): a resume position is inherently per-browser-profile
// / per-PWA-install, no migration or server round-trip needed, and a DB-synced
// version is a clean additive follow-up behind this same seam. All access is
// guarded so SSR and storage-disabled contexts (private mode, sandboxed iframes)
// degrade to sane defaults instead of throwing — mirrors notification-storage.ts.

export interface PlaybackMark {
  /** Paragraph (segment) index. */
  seg: number;
  /** Sentence index within the paragraph. */
  sentence: number;
}

const keyFor = (id: string) => `playback:last:${id}`;

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

function isValidMark(v: unknown): v is PlaybackMark {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.seg === "number" &&
    typeof m.sentence === "number" &&
    Number.isFinite(m.seg) &&
    Number.isFinite(m.sentence) &&
    m.seg >= 0 &&
    m.sentence >= 0
  );
}

/** The last sentence we played audio for in this snippet, or null if none/invalid. */
export function loadLastSentence(id: string): PlaybackMark | null {
  const s = store();
  if (!s || !id) return null;
  try {
    const raw = s.getItem(keyFor(id));
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return isValidMark(v) ? { seg: v.seg, sentence: v.sentence } : null;
  } catch {
    return null;
  }
}

/** Record the last-played sentence. Best-effort: a full/blocked store is a no-op. */
export function saveLastSentence(id: string, mark: PlaybackMark): void {
  const s = store();
  if (!s || !id || !isValidMark(mark)) return;
  try {
    s.setItem(keyFor(id), JSON.stringify({ seg: mark.seg, sentence: mark.sentence }));
    notifyProgress(id, mark);
  } catch {
    /* best-effort: quota / blocked store must not break playback */
  }
}

/** Forget a snippet's resume point (e.g. after restarting from the top). */
export function clearLastSentence(id: string): void {
  const s = store();
  if (!s || !id) return;
  try {
    s.removeItem(keyFor(id));
    notifyProgress(id, null);
  } catch {
    /* ignore */
  }
}

// A tiny same-tab signal so a mounted "{x}/{n} min listen" label (a Collection
// card sitting under the reading-view overlay) reflects progress the instant it
// advances — the card is loaded once on mount, so without this it would stay
// stale until it remounts. The reading view itself keeps its own live `lastMark`
// state, so it doesn't need to listen.
const PROGRESS_EVENT = "playback:progress";

function notifyProgress(id: string, mark: PlaybackMark | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, { detail: { id, mark } }));
}

/** Subscribe to resume-mark changes for ONE snippet id. Returns an unsubscribe. */
export function onPlaybackProgress(
  id: string,
  cb: (mark: PlaybackMark | null) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => {
    const d = (e as CustomEvent<{ id: string; mark: PlaybackMark | null }>).detail;
    if (d && d.id === id) cb(d.mark);
  };
  window.addEventListener(PROGRESS_EVENT, handler);
  return () => window.removeEventListener(PROGRESS_EVENT, handler);
}

/**
 * Whether a mark represents a MEANINGFUL place to continue from. The very start
 * (0,0) is not — a snippet barely begun should still read "Listen", and Continue
 * to sentence 0 would do nothing. So Continue only appears once playback has
 * advanced past the first sentence.
 */
export function hasResumePoint(mark: PlaybackMark | null): boolean {
  return mark != null && (mark.seg > 0 || mark.sentence > 0);
}

export type ListenMode = "listen" | "continue";

/** The primary-button mode the reading view should render for a saved mark. */
export function listenMode(mark: PlaybackMark | null): ListenMode {
  return hasResumePoint(mark) ? "continue" : "listen";
}
