// Pure helpers behind the passage screen's screen-reader experience.
//
// The design (validated with the owner — docs/screen-reader-experience.md):
// the SR never reads passage content (our TTS owns it); each paragraph's
// accessible surface is a SHADOW text element (a plain <p> holding only the
// label) while the real, visual paragraph is aria-hidden and pointer-only.
// Plain text carries no role and no actionable state, so the platform appends
// NOTHING to the label — no "button", no "double tap to activate" (device
// round 7: every role-bearing variant, including the aria-roledescription A/B,
// dragged hint chatter in; the fix was to stop having a role at all).
// Activation still works because TalkBack's double-tap synthesizes a tap at
// the focused node's center: the shadow is pointer-events:none, so the tap
// falls through to the real paragraph, whose click routing recognizes the
// AT event shape (isRealPointer) and toggles playback.

// The ONLY thing a SR speaks for a reading paragraph. Verbose the first time
// the passage session lands focus on a paragraph ("Paragraph 1 of 27" —
// teaches the shape once), terse afterwards ("14 of 27" — minimize
// time-to-goal).
export function paragraphLabel(index: number, total: number, verbose: boolean): string {
  const pos = `${index + 1} of ${total}`;
  return verbose ? `Paragraph ${pos}` : pos;
}

export interface PointerDownRec {
  at: number;
  pointerType: string;
}

// Was this click caused by a REAL pointer (finger, pen, human mouse press)
// rather than an AT activation? Measured on-device (sr.probe, TalkBack on
// Android Chromium): TalkBack double-tap dispatches a synthesized sequence
// typed `pointerType:"mouse"` with a 0–1ms press duration at the node's exact
// center; a real finger is always `pointerType:"touch"`, and a real mouse
// press lasts tens of milliseconds. So: touch/pen ⇒ real; mouse ⇒ real only
// with a human press duration. Routes clicks: real → sentence-seek,
// AT → paragraph toggle.
export function isRealPointer(
  down: PointerDownRec | null,
  now: number,
  windowMs = 800,
  minMousePressMs = 25
): boolean {
  if (!down || now - down.at >= windowMs) return false;
  if (down.pointerType === "touch" || down.pointerType === "pen") return true;
  return now - down.at >= minMousePressMs;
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
