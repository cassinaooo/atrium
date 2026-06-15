// Pure decision logic for the notification permission flow. No browser APIs,
// no storage — just the rules — so it is exhaustively unit-testable. Callers
// feed in the current permission + persisted flags and act on the result.

import type { PushPlatform } from "./push-platform";

export type PermissionState = "default" | "granted" | "denied" | "unsupported";
export type ExplainerSurface = "home" | "shared";

export interface ExplainerGateInput {
  surface: ExplainerSurface;
  permission: PermissionState;
  homeSeen: boolean;
  sharedSeen: boolean;
  hasReceivedShares: boolean;
}

/**
 * Should the pre-permission explainer be shown on this surface right now?
 *
 *  • Home: the first, unconditional opportunity — shown once while the client is
 *    still undecided ("default"). Once the OS has a verdict (granted → nothing to
 *    ask; denied → can't re-prompt from here) the home surface stays quiet; the
 *    shared tab becomes the recovery surface.
 *  • Shared: the second, conditional opportunity — only after the home one was
 *    used, only while not granted, only once, and only with ≥1 received share.
 */
export function shouldShowExplainer(i: ExplainerGateInput): boolean {
  if (i.permission === "granted" || i.permission === "unsupported") return false;
  if (i.surface === "home") return i.permission === "default" && !i.homeSeen;
  // surface === "shared"; permission is "default" or "denied" here.
  return i.homeSeen && !i.sharedSeen && i.hasReceivedShares;
}

// The effective, user-facing state of notifications, derived from the OS
// permission + whether any type is wanted. Drives the Settings status line so the
// user can tell what's actually happening (granted-but-off looks like nothing
// otherwise). `on` implies a live subscription; `blocked` means denied at the OS
// while the user still wants notifications (we can't re-prompt); `needs-install`
// is iOS-in-a-tab, where push only works once added to the Home Screen.
export type NotificationStatus = "on" | "off" | "blocked" | "needs-install" | "unsupported";

export function notificationStatus(args: {
  permission: PermissionState;
  enabled: boolean;
  // The platform's push availability. Optional (defaults to "ready") so existing
  // callers/tests are unaffected; pass detectPushPlatform() to surface the
  // iOS-needs-install / unsupported states.
  platform?: PushPlatform;
}): NotificationStatus {
  const platform = args.platform ?? "ready";
  // Platform availability takes precedence: an iOS tab can't subscribe at all,
  // so the OS permission (always "default"/"unsupported" there) is moot.
  if (platform === "needs-install") return "needs-install";
  if (platform === "unsupported" || args.permission === "unsupported") return "unsupported";
  if (args.permission === "denied") return args.enabled ? "blocked" : "off";
  if (args.permission === "granted") return args.enabled ? "on" : "off";
  return "off"; // "default": never asked → not receiving
}

export interface SaveAction {
  // Fire the OS permission prompt. Only ever true on an explicit Save/Allow with
  // an undecided client — the prompt never fires on a toggle change.
  requestPermission: boolean;
  subscribe: boolean;
  unsubscribe: boolean;
  // The OS already denied us; we can't re-prompt, so guide the user to settings.
  showDeniedGuidance: boolean;
}

const NO_ACTION: SaveAction = {
  requestPermission: false,
  subscribe: false,
  unsubscribe: false,
  showDeniedGuidance: false,
};

/**
 * What should happen when the user commits (Settings → Save, or explainer →
 * Allow), given the current OS permission and whether any type is enabled.
 * The OS prompt is requested only here (not on toggle), and only when undecided.
 */
export function decideSaveAction(args: {
  permission: PermissionState;
  anyEnabled: boolean;
}): SaveAction {
  if (!args.anyEnabled) return { ...NO_ACTION, unsubscribe: true };
  switch (args.permission) {
    case "granted":
      return { ...NO_ACTION, subscribe: true };
    case "default":
      return { ...NO_ACTION, requestPermission: true };
    case "denied":
      return { ...NO_ACTION, showDeniedGuidance: true };
    case "unsupported":
      return NO_ACTION;
  }
}
