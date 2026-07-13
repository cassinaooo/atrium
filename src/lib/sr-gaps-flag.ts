// On-device persistence for the "Screen reader gaps" flag — the Settings →
// ACCESSIBILITY toggle that gates the inter-paragraph silence the TTS player
// injects between paragraphs (the "SR hold" beat in src/lib/audio-engine.ts).
// Kept deliberately local (localStorage, per-browser-profile / per-PWA-install):
// it's a client-only preference with no server sync, mirroring src/lib/links-flag.ts.
//
// Default OFF: absent/garbage stored value ⇒ disabled (no gap). All access is
// guarded so SSR and storage-disabled contexts (private mode, sandboxed iframes)
// degrade to the default instead of throwing.

const KEY = "sr-gaps.enabled";

// Fired on the window when the flag changes, so a mounted consumer (PlayerProvider)
// can flip the engine's hold live without a reload.
export const SR_GAPS_FLAG_CHANGED_EVENT = "sr-gaps-flag:changed";

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

export function getSrGapsEnabled(): boolean {
  return store()?.getItem(KEY) === "true";
}

export function setSrGapsEnabled(enabled: boolean): void {
  try {
    store()?.setItem(KEY, enabled ? "true" : "false");
  } catch {
    /* best-effort: a full/blocked store must not break the toggle */
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SR_GAPS_FLAG_CHANGED_EVENT, { detail: enabled }));
    }
  } catch {
    /* dispatch is a nicety, never a hard dependency */
  }
}
