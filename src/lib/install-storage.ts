// Client-side persistence for the install-prompt state machine. "Per client"
// lives in localStorage — per browser-profile and, for an installed PWA, per
// install — the same granularity notification-storage.ts uses. All access is
// guarded so SSR and storage-disabled contexts (private mode, sandboxed iframes)
// degrade to a clean default instead of throwing.

import { defaultInstallState, type InstallState } from "./install-gating";

const STATE_KEY = "install.state";

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

export function getInstallState(): InstallState {
  const raw = store()?.getItem(STATE_KEY);
  if (!raw) return defaultInstallState();
  try {
    const parsed = JSON.parse(raw) as Partial<InstallState>;
    // Merge over defaults so an old/partial shape still reads sanely.
    return { ...defaultInstallState(), ...parsed };
  } catch {
    return defaultInstallState();
  }
}

export function setInstallState(state: InstallState): void {
  try {
    store()?.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    /* best-effort: a full/blocked store must not break the flow */
  }
}
