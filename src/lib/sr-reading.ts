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

// The ONLY thing a SR speaks for a reading paragraph, in three tiers that get
// terser as the session goes on (minimize time-to-goal once the shape is taught):
//   "full"    → "Paragraph 14 of 27"  (teaches the shape)
//   "terse"   → "14 of 27"
//   "minimal" → "14"                  (steady state — just the number)
export type LabelTier = "full" | "terse" | "minimal";
export function paragraphLabel(index: number, total: number, tier: LabelTier): string {
  const n = index + 1;
  if (tier === "minimal") return `${n}`;
  const pos = `${n} of ${total}`;
  return tier === "full" ? `Paragraph ${pos}` : pos;
}

// The tier for the k-th paragraph announcement of the session (1-based): the
// FIRST is full, the SECOND terse, and every one after that minimal.
export function labelTier(announcement: number): LabelTier {
  if (announcement <= 1) return "full";
  if (announcement === 2) return "terse";
  return "minimal";
}

// The SR lead-in silence (ms) before playback begins, scaled to the announcement
// length: the first two (full / terse) need the ~1.5s beat to finish speaking; the
// minimal ones ("14") are short, so 1s is enough. Keyed on the SAME 1-based
// announcement count as labelTier so the pause tracks the label.
export function leadInMs(announcement: number): number {
  return announcement <= 2 ? 1500 : 1000;
}

export interface PointerDownRec {
  at: number;
  pointerType: string;
  // When the gesture's pointerup landed (recorded by the same document-level
  // listener). A REAL pointer's click fires within a frame of its up; a
  // synthesized click (Orca/keyboard `el.click()`) floats free of any up.
  upAt?: number | null;
}

// Was this click caused by a REAL pointer (finger, pen, human mouse press)
// rather than an AT activation? Measured on-device (sr.probe, TalkBack on
// Android Chromium), and the shape depends on the TARGET:
//   - clickable node (round 4, when paragraphs were role=button): TalkBack
//     dispatches ACTION_CLICK → a synthesized sequence typed
//     `pointerType:"mouse"`, 0–1ms press, at the node's exact center.
//   - NON-clickable node (round 8, the shadow rework): TalkBack falls back to
//     INJECTING A REAL TOUCH GESTURE — `pointerType:"touch"`, still a 0–1ms
//     press (down→click 3–13ms), at the focused node's visible center.
// Real humans can't do that: measured finger taps press for 50–150ms, and a
// real mouse press lasts tens of ms. So the discriminator is PRESS DURATION,
// for every pointer type. One more shape matters: a click that belongs to a
// real gesture fires within a frame or two of its pointerUP — a click with no
// recent up (Orca's ACTION_CLICK, `el.click()`) is synthesized even when some
// unrelated real pointerdown happened in the last second (e.g. a button tap
// just before). Routes clicks: real → sentence-seek, AT → toggle.
export function isRealPointer(
  down: PointerDownRec | null,
  now: number,
  windowMs = 800,
  minPressMs = 25,
  maxSinceUpMs = 150
): boolean {
  if (!down || now - down.at >= windowMs) return false;
  if (now - down.at < minPressMs) return false;
  return down.upAt != null && now - down.upAt <= maxSinceUpMs;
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

