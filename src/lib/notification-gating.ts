// Pure decision logic for the notification permission flow. No browser APIs,
// no storage — just the rules — so it is exhaustively unit-testable. Callers
// feed in the current permission + persisted flags and act on the result.

import type { PushPlatform } from "./push-platform";

export type PermissionState = "default" | "granted" | "denied" | "unsupported";
// Both surfaces live on the Inbox (/shared) now — the notification ask was moved
// off Home to keep the first Home render calm. `inbox` is the first, unconditional
// opportunity (first Inbox visit); `shared` is the second, share-gated one.
export type ExplainerSurface = "inbox" | "shared";

export interface ExplainerGateInput {
  surface: ExplainerSurface;
  permission: PermissionState;
  // Whether the first (unconditional) Inbox opportunity has already been used.
  inboxSeen: boolean;
  sharedSeen: boolean;
  hasReceivedShares: boolean;
}

/**
 * Should the pre-permission explainer be shown on this surface right now?
 *
 *  • Inbox: the first, unconditional opportunity — shown once on the Inbox while
 *    the client is still undecided ("default"). Once the OS has a verdict
 *    (granted → nothing to ask; denied → can't re-prompt from here) it stays
 *    quiet; the share-gated surface becomes the recovery surface.
 *  • Shared: the second, conditional opportunity — only after the first one was
 *    used, only while not granted, only once, and only with ≥1 received share.
 *
 * Both surfaces render on the Inbox; `pickInboxSurface` picks AT MOST ONE per
 * visit (inbox-first), so the two can never stack.
 */
export function shouldShowExplainer(i: ExplainerGateInput): boolean {
  if (i.permission === "granted" || i.permission === "unsupported") return false;
  if (i.surface === "inbox") return i.permission === "default" && !i.inboxSeen;
  // surface === "shared"; permission is "default" or "denied" here.
  return i.inboxSeen && !i.sharedSeen && i.hasReceivedShares;
}

/**
 * On the Inbox, choose which explainer opportunity (if any) to show this visit.
 * The two opportunities are mutually exclusive per visit — the unconditional
 * first-visit one wins, and the share-gated one only gets its turn on a later
 * visit (once the first was used and a share has been received). Returning at
 * most one preserves the "no stacked prompts" guarantee.
 */
export function pickInboxSurface(
  i: Omit<ExplainerGateInput, "surface">
): ExplainerSurface | null {
  if (shouldShowExplainer({ ...i, surface: "inbox" })) return "inbox";
  if (shouldShowExplainer({ ...i, surface: "shared" })) return "shared";
  return null;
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
