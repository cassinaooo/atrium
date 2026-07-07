// On-device persistence for the "Links" feature flag — the Settings → FEATURES
// toggle that gates the link-saving box on the home screen. Kept deliberately
// local (localStorage, per-browser-profile / per-PWA-install): the feature isn't
// ready for prime time, so this is a client-only hide switch with no server sync.
//
// Default OFF: absent/garbage stored value ⇒ disabled. All access is guarded so
// SSR and storage-disabled contexts (private mode, sandboxed iframes) degrade to
// the default instead of throwing. Mirrors src/lib/notification-storage.ts.

const KEY = "links.enabled";

// Fired on the window when the flag changes, so a mounted consumer (AddItemBar)
// can react live without a reload if it's ever co-located with the toggle.
export const LINKS_FLAG_CHANGED_EVENT = "links-flag:changed";

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

export function getLinksEnabled(): boolean {
  return store()?.getItem(KEY) === "true";
}

export function setLinksEnabled(enabled: boolean): void {
  try {
    store()?.setItem(KEY, enabled ? "true" : "false");
  } catch {
    /* best-effort: a full/blocked store must not break the toggle */
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(LINKS_FLAG_CHANGED_EVENT, { detail: enabled }));
    }
  } catch {
    /* dispatch is a nicety, never a hard dependency */
  }
}
