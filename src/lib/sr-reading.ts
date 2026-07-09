// Pure helpers behind the passage screen's screen-reader experience.
//
// The design (validated with the owner — docs/screen-reader-experience.md):
// the SR never reads passage content (our TTS owns it); each paragraph is ONE
// labeled focus stop; focus always pauses the TTS so every announcement
// happens in silence BY CONSTRUCTION; activation toggles playback. Everything
// is framed in terms of focus because focus is the one primitive the platform
// bridges to every AT — and because "is a screen reader active?" is not
// detectable on the web, while the SHAPE of the event stream is.

// The ONLY thing a SR speaks for a reading paragraph. Verbose on the first
// paragraph-focus of a passage session ("Paragraph 1 of 27" — teaches the
// shape once), terse afterwards ("14 of 27" — minimize time-to-goal).
export function paragraphLabel(index: number, total: number, verbose: boolean): string {
  const pos = `${index + 1} of ${total}`;
  return verbose ? `Paragraph ${pos}` : pos;
}

export interface PointerDownRec {
  at: number;
  pointerType: string;
}

// Was this click/focus caused by a REAL pointer (finger, pen, human mouse
// press) rather than an AT activation? Measured on-device (sr.probe, TalkBack
// on Android Chromium): TalkBack double-tap dispatches a synthesized sequence
// typed `pointerType:"mouse"` with a 0–1ms press duration at the node's exact
// center; a real finger is always `pointerType:"touch"`, and a real mouse
// press lasts tens of milliseconds. So: touch/pen ⇒ real; mouse ⇒ real only
// with a human press duration. Gates BOTH click routing (real → sentence-seek,
// AT → paragraph toggle) and pause-on-focus (a sighted tap's incidental focus
// must not pause).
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

export interface GesturePauseRec {
  seg: number;
  at: number;
}

// One TalkBack double-tap arrives as focusin (→ our pause) THEN a click ~1ms
// later (→ toggle). Without this, "double-tap the playing paragraph" would
// pause on focus and immediately resume on the toggle — a net no-op. The pause
// recorded by the focus IS the toggle's effect for the same paragraph within
// the same gesture, so the activation is consumed instead of toggling again.
export function gestureConsumedPause(
  rec: GesturePauseRec | null,
  seg: number,
  now: number,
  windowMs = 600
): boolean {
  return rec != null && rec.seg === seg && now - rec.at < windowMs;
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
// aria-roledescription A/B (device round 6). The paragraph's role slot decides
// what TalkBack appends after the label:
//   "off"   → nothing set: "23 of 57, button" (+ usage hint) — the control.
//   "word"  → "paragraph": spec-conformant and self-teaching ("1 of 57,
//             paragraph"); the label then never needs the verbose form, so the
//             verbose-once machinery is bypassed for this variant.
//   "blank" → a single space: the role-word suppression hack. NON-conformant —
//             the ARIA spec tells UAs to IGNORE whitespace-only values, so this
//             rides on Chromium passing it through; measured on-device only.
// Toggled via ?srrd=word|blank|off on any URL (persisted to localStorage) so
// the owner can flip variants mid-session on the preview.
export type RoleDescVariant = "off" | "word" | "blank";

export const SR_ROLEDESC_KEY = "sr.roledesc";

export function parseRoleDescVariant(v: unknown): RoleDescVariant | null {
  return v === "off" || v === "word" || v === "blank" ? v : null;
}

export function roleDescriptionAttr(v: RoleDescVariant): string | undefined {
  if (v === "word") return "paragraph";
  if (v === "blank") return " ";
  return undefined;
}
