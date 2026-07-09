// Pure helpers behind the passage screen's screen-reader experience.
//
// The design (validated with the owner — docs/screen-reader-experience.md):
// the SR never reads passage content (our TTS owns it); each paragraph is ONE
// labeled focus stop; focus always pauses the TTS so every announcement
// happens in silence BY CONSTRUCTION; activation toggles playback. Everything
// is framed in terms of focus because focus is the one primitive the platform
// bridges to every AT — and because "is a screen reader active?" is not
// detectable on the web, while focus provenance (pointer vs. not) is.

// The ONLY thing a SR speaks for a reading paragraph. Verbose on the first
// paragraph-focus of a passage session ("Paragraph 1 of 27" — teaches the
// shape once), terse afterwards ("14 of 27" — minimize time-to-goal).
export function paragraphLabel(index: number, total: number, verbose: boolean): string {
  const pos = `${index + 1} of ${total}`;
  return verbose ? `Paragraph ${pos}` : pos;
}

// Was this event plausibly caused by a real pointer? A sighted finger tap
// fires pointerdown just before focus/click; AT interactions (TalkBack swipe
// focus, double-tap activation, keyboard Tab) don't. Gates BOTH pause-on-focus
// (don't pause when a sighted tap incidentally focuses the paragraph) and
// click routing (pointer → sentence-seek, AT → paragraph toggle).
export function isPointerDriven(
  lastPointerAt: number | null,
  now: number,
  windowMs = 800
): boolean {
  return lastPointerAt != null && now - lastPointerAt < windowMs;
}

// Leading-edge throttle for the player-state announcer ("rendering" /
// "fetching"): announce immediately on a state entry, unless an announcement
// already fired less than `windowMs` ago. A persisting state does NOT
// re-trigger — only entries do.
export function shouldAnnounce(
  lastAnnounceAt: number | null,
  now: number,
  windowMs = 2000
): boolean {
  return lastAnnounceAt == null || now - lastAnnounceAt >= windowMs;
}
