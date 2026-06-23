// Subtle haptic feedback for seek/playback touch moments, via navigator.vibrate.
// ONE seam so the durations live in one place and every call is guarded.
//
// Support: navigator.vibrate is Android-only (Chrome/Android) — iOS Safari does NOT
// implement it, so this is a no-op there (the primary device, Galaxy Z Fold 6, is
// Android). It also needs sticky user-activation, which a play tap / seek tap already
// grants. Never throws; never blocks the interaction.

export type HapticKind =
  | "tap" // pointer-down to seek (a sentence, or the bar) — fires on contact
  | "snap" // the scrubber crossed into a new marker while held — a tiny "bump"
  | "sentence"; // the spoken sentence advanced while playing

// Very subtle by design — short pulses (ms). Tunable in one place.
const PATTERN: Record<HapticKind, number> = {
  tap: 10,
  snap: 5,
  sentence: 8,
};

// The page is "active" = visible AND focused — i.e. the user is actually looking at
// it, not a pocketed/locked/backgrounded phone (or another window/tab on top).
function pageActive(): boolean {
  if (typeof document === "undefined") return false;
  const visible = document.visibilityState === "visible";
  const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
  return visible && focused;
}

export function haptic(kind: HapticKind, opts?: { requireActive?: boolean }): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  // `requireActive` is for AUTONOMOUS haptics (the sentence-advance tick fires during
  // playback, which may be backgrounded) — never buzz a phone in someone's pocket.
  // Touch-driven haptics (tap/snap) don't need it: the user is holding the screen.
  if (opts?.requireActive && !pageActive()) return;
  try {
    navigator.vibrate(PATTERN[kind]);
  } catch {
    /* vibration is best-effort — never break the interaction */
  }
}
