// Client-side persistence for the notification explainer + per-type prefs.
//
// "Once per client" lives in localStorage: it is per-browser-profile and, for an
// installed PWA, per-install — which is exactly the granularity the product spec
// means by "client". All access is guarded so SSR and storage-disabled contexts
// (private mode, sandboxed iframes) degrade to sane defaults instead of throwing.

import { defaultPrefs, type NotificationPrefs } from "./notification-types";

// The first Inbox opportunity's flag. (Historically "home" — the ask lived on
// Home; it now fires on the Inbox, hence the key rename.)
const INBOX_SEEN_KEY = "notif.explainer.inbox.seen";
const SHARED_SEEN_KEY = "notif.explainer.shared.seen";
const PREFS_KEY = "notif.prefs";

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

function getFlag(key: string): boolean {
  return store()?.getItem(key) === "1";
}

function setFlag(key: string): void {
  try {
    store()?.setItem(key, "1");
  } catch {
    /* best-effort: a full/blocked store must not break the flow */
  }
}

export function getInboxSeen(): boolean {
  return getFlag(INBOX_SEEN_KEY);
}

export function markInboxSeen(): void {
  setFlag(INBOX_SEEN_KEY);
}

export function getSharedSeen(): boolean {
  return getFlag(SHARED_SEEN_KEY);
}

export function markSharedSeen(): void {
  setFlag(SHARED_SEEN_KEY);
}

export function getPrefs(): NotificationPrefs {
  const raw = store()?.getItem(PREFS_KEY);
  if (!raw) return defaultPrefs();
  try {
    const parsed = JSON.parse(raw) as NotificationPrefs;
    // Merge over defaults so a stored partial (or an old shape missing a newer
    // type) still reports the new type as default-on.
    return { ...defaultPrefs(), ...parsed };
  } catch {
    return defaultPrefs();
  }
}

export function setPrefs(prefs: NotificationPrefs): void {
  try {
    store()?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* best-effort */
  }
}
