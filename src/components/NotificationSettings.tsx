"use client";

import { useEffect, useState } from "react";
import NotificationToggleList from "./NotificationToggleList";
import NotificationDeniedGuidance from "./NotificationDeniedGuidance";
import { anyEnabled, defaultPrefs, type NotificationPrefs } from "@/lib/notification-types";
import { decideSaveAction } from "@/lib/notification-gating";
import { getPrefs, setPrefs } from "@/lib/notification-storage";
import {
  permissionState,
  requestPermission,
  subscribeForPush,
  unsubscribeFromPush,
} from "@/lib/push-client";

// The Notifications section of Settings. Toggling a type never asks the OS — the
// browser/OS permission prompt fires ONLY on Save. Saving persists the prefs and
// then, based on the current permission, subscribes / unsubscribes / asks the OS
// / shows recovery guidance (when already denied).
export default function NotificationSettings() {
  const [prefs, setLocalPrefs] = useState<NotificationPrefs>(defaultPrefs);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [denied, setDenied] = useState(false);

  // Load persisted prefs on mount (localStorage + Notification.permission are
  // client-only, so they can't be read during render).
  useEffect(() => {
    const load = () => {
      setLocalPrefs(getPrefs());
      if (permissionState() === "denied") setDenied(true);
    };
    load();
  }, []);

  function change(key: string, next: boolean) {
    setLocalPrefs((p) => ({ ...p, [key]: next }));
    setSaved(false);
    // Deliberately NOT requesting OS permission here — only Save may do that.
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    setPrefs(prefs);

    const enabled = anyEnabled(prefs);
    let action = decideSaveAction({ permission: permissionState(), anyEnabled: enabled });
    if (action.requestPermission) {
      const result = await requestPermission();
      action = decideSaveAction({ permission: result, anyEnabled: enabled });
    }

    // Subscription sync is best-effort background work — don't block the Saved
    // state on a push-service round-trip (or a not-yet-ready service worker).
    if (action.unsubscribe) {
      void unsubscribeFromPush();
    }
    if (action.subscribe) {
      void subscribeForPush();
    }
    setDenied(action.showDeniedGuidance);

    setSaving(false);
    setSaved(true);
  }

  return (
    <div data-testid="notification-settings" className="flex flex-col gap-4">
      <NotificationToggleList prefs={prefs} onChange={change} />

      {denied && <NotificationDeniedGuidance />}

      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="notif-save"
          onClick={save}
          disabled={saving}
          className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        {saved && !denied && (
          <span data-testid="notif-saved" className="text-sm text-green-600">
            Saved
          </span>
        )}
      </div>
    </div>
  );
}
