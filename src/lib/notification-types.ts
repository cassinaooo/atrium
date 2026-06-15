// The catalogue of notification types the user can opt into. Data-driven on
// purpose: the settings list and the pre-permission explainer both map over this
// array, so adding a new type later (e.g. "comments") is a one-line append here
// — no UI changes required.
export interface NotificationType {
  key: string;
  title: string;
  description: string;
}

export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  { key: "shared", title: "Shared with me", description: "Content sent by friends" },
] as const;

// Per-type on/off preferences, keyed by NotificationType.key. Absent key = on
// (types default to enabled).
export type NotificationPrefs = Record<string, boolean>;

export function defaultPrefs(): NotificationPrefs {
  return Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t.key, true]));
}

// True when the user wants at least one kind of notification — i.e. when we
// should hold a live push subscription. A type counts as enabled unless it is
// explicitly set to false.
export function anyEnabled(prefs: NotificationPrefs): boolean {
  return NOTIFICATION_TYPES.some((t) => prefs[t.key] !== false);
}

// Compare two pref sets by their effective on/off per known type (missing key =
// on). Used to disable Save when the toggles match the last-saved state.
export function prefsEqual(a: NotificationPrefs, b: NotificationPrefs): boolean {
  return NOTIFICATION_TYPES.every((t) => (a[t.key] !== false) === (b[t.key] !== false));
}
