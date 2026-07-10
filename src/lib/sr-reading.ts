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

// ---------------------------------------------------------------------------
// Shadow-variant A/B (device round 12). Round 11's empty role="text" shadow
// exposed a name in Blink's tree (CDP-verified) that the ANDROID projection
// evidently drops: focus events announced nothing, and TalkBack's ML content
// detection narrated the pixels underneath ("detected: text, 2 inches"). Two
// candidates, both keeping the label speakable without bare text runs:
//   "flat" → role="text" + aria-label + TEXT CONTENT: content keeps TalkBack's
//            normal speech path alive; role="text" flattens descendants, which
//            may strip the run-level formatting attributes the swipe recital
//            reads. No role word.
//   "img"  → role="img" + aria-label, empty: the alt-text path — the most
//            battle-tested name channel on Android. No text runs, no
//            emptiness-detection. May append "Image".
//   "off"  → the round-11 control (empty role="text").
// Toggled via ?srsh=flat|img|off (persisted to localStorage at app mount).
export type ShadowVariant = "off" | "flat" | "img";

export const SR_SHADOW_KEY = "sr.shadow";

export function parseShadowVariant(v: unknown): ShadowVariant | null {
  return v === "off" || v === "flat" || v === "img" ? v : null;
}
