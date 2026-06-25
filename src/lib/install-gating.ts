// Pure decision logic for WHEN to auto-show the install prompt. No browser APIs,
// no storage, no clock — the caller feeds in the persisted state + `now`, so the
// whole state machine is exhaustively unit-testable (mirrors notification-gating).
//
// State machine (per client / per install):
//   none       → eligible (first opportunity)
//   dismissed  → eligible again only after a 48h cooldown ("not now")
//   denied     → NEVER again automatically (explicit decline)
//   installed  → NEVER again (already a Home-Screen app)
// The Settings "Install" button bypasses this gate entirely — it is an explicit,
// on-demand re-entry, so a dismissed/denied client can still install from there.

export type InstallOutcome = "none" | "dismissed" | "denied" | "installed";

export interface InstallState {
  outcome: InstallOutcome;
  // Epoch ms of the last "not now" dismiss, for the cooldown. null unless dismissed.
  dismissedAt: number | null;
}

// "show again on boot, but no more often than every 48 hours" after a dismiss.
export const DISMISS_COOLDOWN_MS = 48 * 60 * 60 * 1000;

export function defaultInstallState(): InstallState {
  return { outcome: "none", dismissedAt: null };
}

export function recordDismissed(now: number): InstallState {
  return { outcome: "dismissed", dismissedAt: now };
}

export function recordDenied(): InstallState {
  return { outcome: "denied", dismissedAt: null };
}

export function recordInstalled(): InstallState {
  return { outcome: "installed", dismissedAt: null };
}

export function installEligible(i: {
  state: InstallState;
  // Running as an installed PWA (display-mode standalone / navigator.standalone).
  isStandalone: boolean;
  // The platform offers SOME install method right now (native event captured, or
  // iOS Safari tab) — installMethod() !== "none".
  canInstall: boolean;
  now: number;
}): boolean {
  if (i.isStandalone) return false; // already installed
  if (!i.canInstall) return false; // nothing we could show
  switch (i.state.outcome) {
    case "installed":
    case "denied":
      return false;
    case "dismissed":
      return i.now - (i.state.dismissedAt ?? 0) >= DISMISS_COOLDOWN_MS;
    case "none":
      return true;
  }
}
