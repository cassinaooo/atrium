// Test-only PACING override for the Playwright suite (mirrors the `test-alignment`
// cookie in src/lib/alignment-flag.ts, itself mirroring the DISABLE_AUTH /
// `test-worker` cookie pattern in src/auth.ts).
//
// The reading view deliberately defers playback behind the SR lead-in beat
// (src/lib/sr-reading.ts leadInMs — ~1s of wall-clock announcement space before
// every play/tap start, an owner-specified a11y behavior). That beat is a JS
// timer, so it costs the UI suite ~1s × every playback start (~60-90 starts/run)
// at ANY playbackRate. Specs that aren't testing the beat itself opt into a
// short beat via a `test-pace=1` cookie; the SR specs (passage-sr) set no cookie
// and keep the real timing, so the beat's behavior stays covered.
//
// Inert in real use: no product code sets the cookie, and a user setting it by
// hand only shortens their own announcement pause (harmless; the announcement
// itself still fires). Client-only by design — the beat lives in a client timer.
export function isTestPace(): boolean {
  return typeof document !== "undefined" && /(?:^|;\s*)test-pace=1(?:;|$)/.test(document.cookie);
}

// Short but comfortably PAST the async pause-event drain: startWithLeadIn
// pause()s then resumes after the beat, and if the beat undercuts the drain the
// late onPaused clobbers the resume → playback sticks paused (the #201 race the
// real ~1s beat incidentally masks — 50ms measurably flaked ~30% serially).
// 250ms keeps the de-racing margin while still saving ~75% of every beat.
export const TEST_PACE_LEAD_IN_MS = 250;
