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

export function haptic(kind: HapticKind): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(PATTERN[kind]);
  } catch {
    /* vibration is best-effort — never break the interaction */
  }
}
