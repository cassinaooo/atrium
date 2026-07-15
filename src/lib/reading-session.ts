// Per-passage READING SESSION accumulator — the source of the listening-
// engagement product metrics ("measure engagement in listening minutes").
//
// One session exists at a time (readers are modal: the overlay/route mounts one
// passage, and SnippetView hard-stops the player on leave, so a passage's audio
// only plays while its reader is mounted). SnippetReader owns the lifecycle
// (start on mount / end on unmount — both surfaces); PlayerProvider feeds the
// audio ground truth (noteListenStart on the engine's `playing`, noteListenStop
// on pause/ended/error), gated here on the queue's groupId so foreign audio
// never counts.
//
// Two stopwatches, deliberately different:
//   listened_ms     — wall-clock while THIS passage's audio is audibly playing.
//                     Keeps counting while hidden/locked — background listening
//                     is the product's core feature and exactly what makes this
//                     number diverge from page time.
//   page_visible_ms — wall-clock while the reader is mounted AND the document
//                     is visible (the "time spent on the page itself").
//
// Emission model: `reading.engagement` carries DELTAS since the previous flush
// and resets — so PostHog `sum(listened_ms)` / `sum(page_visible_ms)` per
// snippet_id is exact with no session dedup. Flush points:
//   close     — the reader unmounted / swapped passages (the normal end)
//   hidden    — the tab went to the background (protects against a process
//               kill while backgrounded)
//   heartbeat — every 60s WHILE audio is playing (protects a long locked-screen
//               listen; a kill loses at most the last <60s)
//   pagehide  — the page itself is going away
// Zero-delta flushes are skipped, so idle transitions emit nothing.
//
// `sample.opened` fires when a sample-passage session starts (the reader is on
// screen); `sample.listened` — the conversion-funnel step — fires ONCE per
// session, at the first moment sample audio actually starts (engine ground
// truth, not tap intent). Together: sample.opened → sample.listened is the
// open-to-listen conversion.
//
// Everything here must be safe during SSR and must never throw into the app;
// all entry points no-op without a window/session.
import { trackEvent } from "./telemetry";
import { apiFetch } from "./api-fetch";

export type EngagementFlushReason = "close" | "hidden" | "heartbeat" | "pagehide";

const HEARTBEAT_MS = 60_000;

// "engaged = at least one session with more than 2 min of listening time" — the
// per-passage-session threshold that promotes a user to the `engaged` segment
// (sample passage excluded). See docs/customer-journey.md.
const ENGAGED_MS = 120_000;

interface Session {
  snippetId: string;
  sample: boolean;
  // Accrued deltas since the last flush…
  listenedMs: number;
  visibleMs: number;
  // …plus the open interval starts (null = that stopwatch isn't running).
  listenStart: number | null;
  visibleStart: number | null;
  sampleListenedEmitted: boolean;
  // The "listen" meaningful action — emitted once per session at first audio.
  listenStartedEmitted: boolean;
  // CUMULATIVE listening this session (never reset on flush, unlike listenedMs) —
  // drives the >2 min `user.engaged` milestone, which fires at most once.
  listenedTotalMs: number;
  engagedEmitted: boolean;
  heartbeat: ReturnType<typeof setInterval> | null;
}

let session: Session | null = null;

function now(): number {
  return Date.now();
}

function pageVisible(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "visible";
}

// Promote to the `engaged` segment once this (non-sample) session has accumulated
// >2 min of listening. Fires at most once per session. The sample onboarding
// passage is excluded by definition.
function maybeEmitEngaged(s: Session): void {
  if (s.sample || s.engagedEmitted) return;
  if (s.listenedTotalMs >= ENGAGED_MS) {
    s.engagedEmitted = true;
    trackEvent("user.engaged", { snippet_id: s.snippetId, listened_ms: Math.round(s.listenedTotalMs) });
    // Server beacon: stamp first_engagement_at (anchors the demo→free 24h timer).
    // Best-effort + idempotent server-side — a failure must never break playback.
    apiFetch("/api/engagement", { method: "POST" }).catch(() => {});
  }
}

// Fold any open intervals into the accrued counters, re-anchoring the starts —
// so a flush mid-listen keeps the stopwatch running without double counting.
function settle(s: Session): void {
  const t = now();
  if (s.listenStart != null) {
    const d = t - s.listenStart;
    s.listenedMs += d;
    s.listenedTotalMs += d;
    s.listenStart = t;
    maybeEmitEngaged(s);
  }
  if (s.visibleStart != null) {
    s.visibleMs += t - s.visibleStart;
    s.visibleStart = t;
  }
}

function flush(s: Session, reason: EngagementFlushReason): void {
  settle(s);
  const listened = Math.round(s.listenedMs);
  const visible = Math.round(s.visibleMs);
  s.listenedMs = 0;
  s.visibleMs = 0;
  if (listened <= 0 && visible <= 0) return; // nothing happened — no empty events
  trackEvent("reading.engagement", {
    snippet_id: s.snippetId,
    sample: s.sample,
    listened_ms: listened,
    page_visible_ms: visible,
    reason,
  });
}

function stopHeartbeat(s: Session): void {
  if (s.heartbeat != null) {
    clearInterval(s.heartbeat);
    s.heartbeat = null;
  }
}

function onVisibilityChange(): void {
  const s = session;
  if (!s) return;
  if (pageVisible()) {
    if (s.visibleStart == null) s.visibleStart = now();
  } else {
    settle(s);
    s.visibleStart = null;
    // The OS may kill a backgrounded PWA without another event — bank what we
    // have. (Audio may keep playing; the heartbeat covers the rest.)
    flush(s, "hidden");
  }
}

function onPageHide(): void {
  const s = session;
  if (!s) return;
  flush(s, "pagehide");
}

function teardown(s: Session): void {
  stopHeartbeat(s);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("pagehide", onPageHide);
  session = null;
}

/** Begin a reading session for the mounted passage. An still-open previous
 *  session (passage swap) is flushed and closed first. */
export function startReadingSession(opts: { snippetId: string; sample: boolean }): void {
  if (typeof window === "undefined") return;
  if (session) {
    flush(session, "close");
    teardown(session);
  }
  session = {
    snippetId: opts.snippetId,
    sample: opts.sample,
    listenedMs: 0,
    visibleMs: 0,
    listenStart: null,
    visibleStart: pageVisible() ? now() : null,
    sampleListenedEmitted: false,
    listenStartedEmitted: false,
    listenedTotalMs: 0,
    engagedEmitted: false,
    heartbeat: null,
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  if (opts.sample) {
    trackEvent("sample.opened", { snippet_id: opts.snippetId });
  }
}

/** End the session for `snippetId` (reader unmounted). A stale id — cleanup
 *  arriving after the next session already started — is a no-op. */
export function endReadingSession(snippetId: string): void {
  const s = session;
  if (!s || s.snippetId !== snippetId) return;
  flush(s, "close");
  teardown(s);
}

/** Audio for queue-group `groupId` actually started playing (engine `playing`).
 *  Foreign groups (another passage's clip, a share preview) don't count. */
export function noteListenStart(groupId: string | undefined): void {
  const s = session;
  if (!s || groupId !== s.snippetId) return;
  if (s.listenStart == null) s.listenStart = now();
  // THE "listen" meaningful action — first ground-truth audio of this session.
  if (!s.listenStartedEmitted) {
    s.listenStartedEmitted = true;
    trackEvent("listen.started", { snippet_id: s.snippetId, sample: s.sample });
  }
  if (s.sample && !s.sampleListenedEmitted) {
    s.sampleListenedEmitted = true;
    trackEvent("sample.listened", { snippet_id: s.snippetId });
  }
  if (s.heartbeat == null) {
    s.heartbeat = setInterval(() => {
      const cur = session;
      if (cur) flush(cur, "heartbeat");
    }, HEARTBEAT_MS);
  }
}

/** Audio stopped (pause / ended / error) — close the listening stopwatch. */
export function noteListenStop(): void {
  const s = session;
  if (!s) return;
  if (s.listenStart != null) {
    const d = now() - s.listenStart;
    s.listenedMs += d;
    s.listenedTotalMs += d;
    s.listenStart = null;
    maybeEmitEngaged(s);
  }
  stopHeartbeat(s);
}
