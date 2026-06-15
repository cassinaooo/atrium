"use client";

import { useEffect, useState } from "react";
import NotificationToggleList from "./NotificationToggleList";
import NotificationDeniedGuidance from "./NotificationDeniedGuidance";
import NotificationInstallGuidance from "./NotificationInstallGuidance";
import {
  anyEnabled,
  defaultPrefs,
  prefsEqual,
  type NotificationPrefs,
} from "@/lib/notification-types";
import {
  decideSaveAction,
  notificationStatus,
  type NotificationStatus,
  type PermissionState,
} from "@/lib/notification-gating";
import { getPrefs, setPrefs } from "@/lib/notification-storage";
import {
  detectPushPlatform,
  permissionState,
  requestPermission,
  subscribeForPush,
  unsubscribeFromPush,
} from "@/lib/push-client";
import type { PushPlatform } from "@/lib/push-platform";
import { trackEvent } from "@/lib/telemetry";

// User-facing copy + tone for each effective status (see notificationStatus).
const STATUS_META: Record<NotificationStatus, { label: string; dot: string; text: string }> = {
  on: { label: "On", dot: "bg-green-500", text: "text-green-700" },
  off: { label: "Off", dot: "bg-gray-400", text: "text-gray-500" },
  blocked: { label: "Blocked in device settings", dot: "bg-amber-500", text: "text-amber-700" },
  "needs-install": { label: "Add to Home Screen to enable", dot: "bg-blue-500", text: "text-blue-700" },
  unsupported: { label: "Not supported on this device", dot: "bg-gray-400", text: "text-gray-500" },
};

// The Notifications section of Settings. Toggling a type never asks the OS — the
// browser/OS permission prompt fires ONLY on Save. Saving persists the prefs and
// then, based on the current permission, subscribes / unsubscribes / asks the OS
// / shows recovery guidance (when already denied).
export default function NotificationSettings() {
  const [prefs, setLocalPrefs] = useState<NotificationPrefs>(defaultPrefs);
  // The last-saved prefs, so Save can disable when nothing changed (like the
  // display-name field). Seeded from storage on mount, advanced on each save.
  const [savedPrefs, setSavedPrefs] = useState<NotificationPrefs>(defaultPrefs);
  const [permission, setPermission] = useState<PermissionState>("default");
  const [platform, setPlatform] = useState<PushPlatform>("ready");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Load persisted prefs + current permission/platform on mount (localStorage +
  // Notification.permission + navigator are client-only, so they can't be read
  // during render).
  useEffect(() => {
    const load = () => {
      const stored = getPrefs();
      setLocalPrefs(stored);
      setSavedPrefs(stored);
      setPermission(permissionState());
      setPlatform(detectPushPlatform());
    };
    load();
  }, []);

  // Effective state reflects what's actually committed (savedPrefs), not the
  // in-progress toggle — so the status tells the truth while the user edits.
  const status = notificationStatus({ permission, enabled: anyEnabled(savedPrefs), platform });

  // iOS Safari tab: push can't work until the app is installed. Show the
  // Add-to-Home-Screen guidance instead of a toggle that silently does nothing.
  const showInstallGuidance = platform === "needs-install";

  // Already blocked at the OS while the user still wants notifications: surface
  // the recovery guidance (we can't re-prompt). Derived, so it reacts to toggles.
  const showDeniedGuidance =
    !showInstallGuidance && permission === "denied" && anyEnabled(prefs);

  // Save is enabled only when committing would actually do something:
  //  • the toggles differ from the last-saved state, OR
  //  • a type is on but the OS was never asked (permission "default") — without
  //    this, a client that dismissed the explainer could never enable from here.
  const prefsChanged = !prefsEqual(prefs, savedPrefs);
  const pendingAsk = anyEnabled(prefs) && permission === "default";
  const dirty = prefsChanged || pendingAsk;

  function change(key: string, next: boolean) {
    setLocalPrefs((p) => ({ ...p, [key]: next }));
    setSaved(false);
    // Deliberately NOT requesting OS permission here — only Save may do that.
  }

  async function save() {
    if (saving || !dirty) return;
    setSaving(true);
    setSaved(false);
    setPrefs(prefs);
    setSavedPrefs(prefs);

    const enabled = anyEnabled(prefs);
    let resultPermission = permission;
    let action = decideSaveAction({ permission, anyEnabled: enabled });
    if (action.requestPermission) {
      resultPermission = await requestPermission();
      setPermission(resultPermission);
      action = decideSaveAction({ permission: resultPermission, anyEnabled: enabled });
    }

    // Subscription sync is best-effort background work — don't block the Saved
    // state on a push-service round-trip (or a not-yet-ready service worker).
    if (action.unsubscribe) {
      void unsubscribeFromPush();
    }
    if (action.subscribe) {
      void subscribeForPush();
    }

    trackEvent("notif.settings.saved", {
      enabled,
      permission: resultPermission,
      status: notificationStatus({ permission: resultPermission, enabled }),
    });

    setSaving(false);
    setSaved(true);
  }

  const statusMeta = STATUS_META[status];

  return (
    <div data-testid="notification-settings" className="flex flex-col gap-4">
      {/* Effective state — so granted-but-muted / blocked / unsupported aren't
          invisible behind a single toggle. */}
      <p
        data-testid="notif-status"
        data-status={status}
        className={`flex items-center gap-2 text-xs font-medium ${statusMeta.text}`}
      >
        <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
        {statusMeta.label}
      </p>

      <NotificationToggleList prefs={prefs} onChange={change} />

      {showInstallGuidance && <NotificationInstallGuidance />}
      {showDeniedGuidance && <NotificationDeniedGuidance />}

      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="notif-save"
          onClick={save}
          disabled={saving || !dirty}
          className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        {saved && !showDeniedGuidance && (
          <span data-testid="notif-saved" className="text-sm text-green-600">
            Saved
          </span>
        )}
      </div>
    </div>
  );
}
