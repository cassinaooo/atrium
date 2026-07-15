// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
// The engagement milestone also fires a best-effort server beacon (POST
// /api/engagement) — mock it so tests don't hit the network and can assert it.
vi.mock("@/lib/api-fetch", () => ({ apiFetch: vi.fn(() => Promise.resolve(new Response("{}"))) }));
import { apiFetch } from "@/lib/api-fetch";
import { setAnalyticsClient, setSentryClient } from "@/lib/telemetry";
import {
  startReadingSession,
  endReadingSession,
  noteListenStart,
  noteListenStop,
} from "@/lib/reading-session";

// The per-passage reading/listening session accumulator behind the listening-
// engagement metrics. Tested THROUGH the real telemetry seam (a mock PostHog
// client injected via setAnalyticsClient) so these tests also prove the new
// events are on the product-analytics allowlist and reach PostHog with the
// exact props the insights will sum.
//
// Contract under test:
//   - reading.engagement carries DELTAS since the previous flush (listened_ms /
//     page_visible_ms reset on every emit), so PostHog `sum()` is exact with no
//     dedup — robust to PWA process kills (only the tail since the last flush
//     is lost).
//   - listened_ms = wall-clock while audio for THIS passage is actually playing
//     (background listening counts); page_visible_ms = wall-clock while the
//     reader is open AND the document is visible.
//   - sample.listened fires ONCE per session, at the first moment sample-passage
//     audio actually starts (the conversion-funnel step).

function mockAnalytics() {
  return { capture: vi.fn(), identify: vi.fn(), reset: vi.fn() };
}

let ph: ReturnType<typeof mockAnalytics>;

// Emitted reading.engagement payloads, in order.
function engagements() {
  return ph.capture.mock.calls.filter((c) => c[0] === "reading.engagement").map((c) => c[1]);
}
function sampleListens() {
  return ph.capture.mock.calls.filter((c) => c[0] === "sample.listened").map((c) => c[1]);
}
function sampleOpens() {
  return ph.capture.mock.calls.filter((c) => c[0] === "sample.opened").map((c) => c[1]);
}
function listenStarts() {
  return ph.capture.mock.calls.filter((c) => c[0] === "listen.started").map((c) => c[1]);
}
function engagedEvents() {
  return ph.capture.mock.calls.filter((c) => c[0] === "user.engaged").map((c) => c[1]);
}

let visibility: DocumentVisibilityState = "visible";
function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  ph = mockAnalytics();
  setAnalyticsClient(ph);
  setSentryClient(null);
});

afterEach(() => {
  // Always tear down the module-level session so tests can't leak into each other.
  endReadingSession("s-1");
  endReadingSession("s-2");
  setAnalyticsClient(null);
  vi.useRealTimers();
});

describe("reading-session — listened vs page-visible accumulation", () => {
  it("emits one reading.engagement on close with listened + visible wall-clock", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    vi.advanceTimersByTime(2_000); // reading, no audio
    noteListenStart("s-1");
    vi.advanceTimersByTime(5_000); // listening in foreground
    noteListenStop();
    vi.advanceTimersByTime(1_000); // reading again
    endReadingSession("s-1");

    expect(engagements()).toEqual([
      {
        snippet_id: "s-1",
        sample: false,
        listened_ms: 5_000,
        page_visible_ms: 8_000,
        reason: "close",
      },
    ]);
  });

  it("ignores audio that belongs to a different passage", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("other-snippet");
    vi.advanceTimersByTime(4_000);
    noteListenStop();
    endReadingSession("s-1");

    expect(engagements()).toEqual([
      expect.objectContaining({ snippet_id: "s-1", listened_ms: 0, page_visible_ms: 4_000 }),
    ]);
  });

  it("keeps counting listened time while hidden (background listening) but not page time", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(3_000); // foreground listening
    setVisibility("hidden"); // lock screen — flushes what we have
    vi.advanceTimersByTime(10_000); // locked-screen listening
    setVisibility("visible");
    vi.advanceTimersByTime(2_000); // foreground listening again
    noteListenStop();
    endReadingSession("s-1");

    const flushes = engagements();
    // Going hidden flushed the foreground chunk…
    expect(flushes[0]).toEqual(
      expect.objectContaining({ listened_ms: 3_000, page_visible_ms: 3_000, reason: "hidden" })
    );
    // …and deltas are exact: totals across flushes equal the real totals.
    const listened = flushes.reduce((a, f) => a + (f.listened_ms as number), 0);
    const visible = flushes.reduce((a, f) => a + (f.page_visible_ms as number), 0);
    expect(listened).toBe(15_000); // 3 + 10 + 2 — hidden time COUNTS as listening
    expect(visible).toBe(5_000); // 3 + 2 — hidden time does NOT count as page time
  });

  it("emits a heartbeat flush every 60s while listening, and stops when paused", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(60_000);
    expect(engagements()).toEqual([
      expect.objectContaining({ listened_ms: 60_000, reason: "heartbeat" }),
    ]);
    vi.advanceTimersByTime(60_000);
    expect(engagements()).toHaveLength(2);

    noteListenStop();
    vi.advanceTimersByTime(180_000); // paused — no heartbeats
    expect(engagements()).toHaveLength(2);
  });

  it("flushes on pagehide (the page may be going away for good)", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(7_000);
    window.dispatchEvent(new Event("pagehide"));

    expect(engagements()).toEqual([
      expect.objectContaining({ listened_ms: 7_000, reason: "pagehide" }),
    ]);
  });

  it("emits nothing for a zero-activity flush (no empty events)", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    endReadingSession("s-1"); // 0 ms open, no audio
    expect(engagements()).toEqual([]);
  });

  it("starting a new session flushes and closes the previous one", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(4_000);
    startReadingSession({ snippetId: "s-2", sample: false }); // reader swapped passages
    vi.advanceTimersByTime(2_000);
    endReadingSession("s-2");

    expect(engagements()).toEqual([
      expect.objectContaining({ snippet_id: "s-1", listened_ms: 4_000 }),
      expect.objectContaining({ snippet_id: "s-2", listened_ms: 0, page_visible_ms: 2_000 }),
    ]);
  });

  it("ending a session that is not current is a no-op (stale unmount ordering)", () => {
    startReadingSession({ snippetId: "s-2", sample: false });
    endReadingSession("s-1"); // late cleanup from a previous reader
    vi.advanceTimersByTime(1_000);
    endReadingSession("s-2");
    expect(engagements()).toEqual([expect.objectContaining({ snippet_id: "s-2" })]);
  });

  it("audio signals with no session are safe no-ops", () => {
    expect(() => {
      noteListenStart("s-1");
      noteListenStop();
    }).not.toThrow();
    expect(engagements()).toEqual([]);
  });
});

describe("reading-session — sample.listened funnel step", () => {
  it("fires once, at the first audio start of a sample-passage session", () => {
    startReadingSession({ snippetId: "s-1", sample: true });
    noteListenStart("s-1");
    vi.advanceTimersByTime(1_000);
    noteListenStop();
    noteListenStart("s-1"); // resume — must not re-fire
    noteListenStop();
    endReadingSession("s-1");

    expect(sampleListens()).toEqual([{ snippet_id: "s-1" }]);
  });

  it("does not fire for a non-sample passage, nor before audio actually starts", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    endReadingSession("s-1");

    startReadingSession({ snippetId: "s-2", sample: true }); // opened but never played
    endReadingSession("s-2");

    expect(sampleListens()).toEqual([]);
  });

  it("fires sample.opened when a sample session starts — once per session, again on a reopen", () => {
    startReadingSession({ snippetId: "s-1", sample: true });
    endReadingSession("s-1");
    startReadingSession({ snippetId: "s-1", sample: true }); // reopened later = a new session
    endReadingSession("s-1");

    expect(sampleOpens()).toEqual([{ snippet_id: "s-1" }, { snippet_id: "s-1" }]);
  });

  it("does not fire sample.opened for a non-sample passage", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    endReadingSession("s-1");
    expect(sampleOpens()).toEqual([]);
  });

  it("tags reading.engagement with sample=true for the sample passage", () => {
    startReadingSession({ snippetId: "s-1", sample: true });
    vi.advanceTimersByTime(1_000);
    endReadingSession("s-1");
    expect(engagements()).toEqual([expect.objectContaining({ sample: true })]);
  });
});

describe("reading-session — listen.started (the 'listen' meaningful action)", () => {
  it("fires once per session at the first audio start, tagged with the sample flag", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(1_000);
    noteListenStop();
    noteListenStart("s-1"); // resume — must NOT re-fire within the same session
    noteListenStop();
    endReadingSession("s-1");

    expect(listenStarts()).toEqual([{ snippet_id: "s-1", sample: false }]);
  });

  it("fires for the sample passage too (listening to the sample is still a 'listen')", () => {
    startReadingSession({ snippetId: "s-1", sample: true });
    noteListenStart("s-1");
    noteListenStop();
    endReadingSession("s-1");

    expect(listenStarts()).toEqual([{ snippet_id: "s-1", sample: true }]);
  });

  it("does not fire before audio actually starts, nor for a foreign passage's audio", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("other-snippet"); // another passage's clip
    endReadingSession("s-1");
    expect(listenStarts()).toEqual([]);
  });

  it("fires again for a brand-new session on the same passage", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    endReadingSession("s-1");
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    endReadingSession("s-1");
    expect(listenStarts()).toHaveLength(2);
  });
});

describe("reading-session — user.engaged (>2 min listening in one session)", () => {
  it("fires once when a non-sample session crosses 2 min of listening", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(200_000); // 3m20s of continuous listening (heartbeats settle en route)
    noteListenStop();
    endReadingSession("s-1");

    expect(engagedEvents()).toHaveLength(1);
    expect(engagedEvents()[0]).toEqual(
      expect.objectContaining({ snippet_id: "s-1" })
    );
    expect(engagedEvents()[0].listened_ms as number).toBeGreaterThanOrEqual(120_000);
    // The server engagement beacon fired once (stamps first_engagement_at).
    expect(apiFetch).toHaveBeenCalledWith("/api/engagement", { method: "POST" });
  });

  it("does NOT fire below the 2-min threshold", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(119_000);
    noteListenStop();
    endReadingSession("s-1");
    expect(engagedEvents()).toEqual([]);
  });

  it("counts background (hidden) listening toward the 2-min threshold", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(30_000);
    setVisibility("hidden"); // locked screen — listening continues in background
    vi.advanceTimersByTime(100_000);
    setVisibility("visible");
    noteListenStop();
    endReadingSession("s-1");
    expect(engagedEvents()).toHaveLength(1);
  });

  it("never fires for the sample onboarding passage", () => {
    startReadingSession({ snippetId: "s-1", sample: true });
    noteListenStart("s-1");
    vi.advanceTimersByTime(300_000);
    noteListenStop();
    endReadingSession("s-1");
    expect(engagedEvents()).toEqual([]);
  });

  it("fires at most once per session even across pause/resume", () => {
    startReadingSession({ snippetId: "s-1", sample: false });
    noteListenStart("s-1");
    vi.advanceTimersByTime(130_000);
    noteListenStop();
    noteListenStart("s-1");
    vi.advanceTimersByTime(130_000);
    noteListenStop();
    endReadingSession("s-1");
    expect(engagedEvents()).toHaveLength(1);
  });
});
