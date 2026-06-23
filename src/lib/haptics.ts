// Haptic feedback for touch moments, via navigator.vibrate.
// ONE seam so the durations live in one place and every call is guarded.
//
// Vocabulary is INTENSITY, not semantics: `soft` < `medium` < `hard`.
//   - hard   — a tap that changes UI or system state (tap a card, a button, a
//              nav tab, a context-menu item, the player controls…). This is the
//              dominant level; the global listener below fires it when the tap
//              actually LANDS (on `click`), not on first contact.
//   - medium — the spoken sentence advanced while playing (autonomous tick).
//   - soft   — the scrubber crossed into a new marker while held (a tiny detent
//              "bump"); the subtlest level.
//
// Support: navigator.vibrate is Android-only (Chrome/Android) — iOS Safari does NOT
// implement it, so this is a no-op there (the primary device, Galaxy Z Fold 6, is
// Android). It also needs sticky user-activation, which a tap already grants.
// Never throws; never blocks the interaction.

export type HapticLevel = "soft" | "medium" | "hard";

// Very subtle by design — short pulses (ms). Tunable in one place. Ordered
// soft < medium < hard so the level name tracks the felt intensity.
const PATTERN: Record<HapticLevel, number> = {
  soft: 4,
  medium: 6,
  hard: 8,
};

// The page is "active" = visible AND focused — i.e. the user is actually looking at
// it, not a pocketed/locked/backgrounded phone (or another window/tab on top).
function pageActive(): boolean {
  if (typeof document === "undefined") return false;
  const visible = document.visibilityState === "visible";
  const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
  return visible && focused;
}

export function haptic(level: HapticLevel, opts?: { requireActive?: boolean }): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  // `requireActive` is for AUTONOMOUS haptics (the sentence-advance tick fires during
  // playback, which may be backgrounded) — never buzz a phone in someone's pocket.
  // Touch-driven haptics (every `hard` tap, the scrubber `soft` detents) don't need
  // it: the user is holding the screen.
  if (opts?.requireActive && !pageActive()) return;
  try {
    navigator.vibrate(PATTERN[level]);
  } catch {
    /* vibration is best-effort — never break the interaction */
  }
}

// --- Global "hard on every state-changing tap" ----------------------------------
//
// Rather than thread a haptic call through ~30 buttons (there is no shared Button
// component), we listen ONCE for `click` in the capture phase and fire `hard` when
// the tap RESOLVES on an interactive, enabled control. Gating on `click` (not
// `pointerdown`) means a press you slide off of — or a long-press that turns into a
// drag/reorder, where the synthetic click is suppressed — does NOT buzz: the buzz
// confirms an action that actually happened, not mere contact. This selector set is
// the authoritative list of what buzzes:
//   - button:not([disabled])  every <button>: player play/pause/prev/next, the
//                             3-dots trigger, Save/Cancel/Allow/Deny/Share/close,
//                             the back button, the avatar menu trigger…
//   - [role="menuitem"]       items INSIDE a menu (Share/Archive/Delete, user menu)
//   - a[href]                 the bottom nav tabs, the snippet play-chip, links
//   - [role="link"]           a tappable card (CollectionRow)
//   - [role="switch"]         the notification toggles
//   - [role="button"]         any element styled as a button via role
//   - [data-haptic="hard"]    explicit opt-in for a state-changing element that is
//                             none of the above (e.g. a dialog backdrop/scrim that
//                             closes on tap)
//
// Deliberately NOT covered: text inputs/textareas (focusing a field isn't an action
// worth buzzing) and the reading-view sentence tap (it self-fires `hard`, and only
// when a tap actually resolves a seek — tapping dead space changes nothing). Neither
// matches the selector, so there's no double-buzz with the explicit calls.
const INTERACTIVE_SELECTOR = [
  "button:not([disabled])",
  '[role="button"]',
  '[role="menuitem"]',
  '[role="switch"]',
  '[role="link"]',
  "a[href]",
  '[data-haptic="hard"]',
].join(",");

// Pure decision: does a tap on `el` land on a state-changing control?
// Walks up via closest() so an icon/label inside a button still counts, and treats
// an aria-disabled ancestor (or an opted-out `data-haptic="off"`) as inert.
export function isInteractiveTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as Element).closest !== "function") return false;
  const hit = (el as Element).closest(INTERACTIVE_SELECTOR);
  if (!hit) return false;
  if (hit.closest('[data-haptic="off"]')) return false;
  if (hit.getAttribute("aria-disabled") === "true") return false;
  return true;
}

// Attach the global listener. Returns a cleanup fn. Capture phase so a handler that
// calls stopPropagation on the click can't suppress the buzz; `click` (not
// `pointerdown`) so we only fire once the tap actually lands.
export function installGlobalTapHaptics(): () => void {
  if (typeof document === "undefined") return () => {};
  const onClick = (e: MouseEvent) => {
    // Primary button only — right-click fires `contextmenu`, aux fires `auxclick`,
    // so a stray secondary `button` here is still worth skipping.
    if (typeof e.button === "number" && e.button > 0) return;
    if (isInteractiveTarget(e.target)) haptic("hard");
  };
  document.addEventListener("click", onClick, { capture: true });
  return () => document.removeEventListener("click", onClick, { capture: true });
}
