"use client";

import { useEffect, useState } from "react";
import NotificationToggleList from "./NotificationToggleList";
import NotificationDeniedGuidance from "./NotificationDeniedGuidance";
import NotificationInstallGuidance from "./NotificationInstallGuidance";
import { anyEnabled, type NotificationPrefs } from "@/lib/notification-types";
import { decideSaveAction, type ExplainerSurface } from "@/lib/notification-gating";
import { getPrefs, setPrefs } from "@/lib/notification-storage";
import {
  detectPushPlatform,
  permissionState,
  requestPermission,
  subscribeForPush,
  unsubscribeFromPush,
} from "@/lib/push-client";
import { trackEvent } from "@/lib/telemetry";

// Our own pre-permission prompt, shown BEFORE the browser/OS permission API is
// ever called, so the user understands what they're granting. "Allow" proceeds
// to the real OS request (and subscribes); "Deny" dismisses without asking the
// OS. Per-type toggles mirror Settings. Centered modal (z-[70]), matching
// ConfirmDialog. Gating/when-to-show lives in NotificationExplainerGate.
export default function NotificationExplainer({
  surface,
  onClose,
}: {
  surface: ExplainerSurface;
  onClose: () => void;
}) {
  const [prefs, setLocalPrefs] = useState<NotificationPrefs>(getPrefs);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [needsInstall, setNeedsInstall] = useState(false);

  // Escape dismisses (same "nothing happens" affordance as ConfirmDialog).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function change(key: string, next: boolean) {
    setLocalPrefs((p) => ({ ...p, [key]: next }));
  }

  async function allow() {
    setBusy(true);
    setPrefs(prefs);

    // iOS Safari tab: the Push API only exists in an installed PWA, so the OS
    // prompt would never appear. Guide to Add-to-Home-Screen instead of closing
    // as if it worked.
    if (detectPushPlatform() === "needs-install") {
      trackEvent("notif.explainer.allowed", { surface, permission: "unsupported", enabled: anyEnabled(prefs) });
      setNeedsInstall(true);
      setBusy(false);
      return;
    }

    const enabled = anyEnabled(prefs);
    let resultPermission = permissionState();
    let action = decideSaveAction({ permission: resultPermission, anyEnabled: enabled });
    if (action.requestPermission) {
      resultPermission = await requestPermission();
      action = decideSaveAction({ permission: resultPermission, anyEnabled: enabled });
    }

    trackEvent("notif.explainer.allowed", { surface, permission: resultPermission, enabled });

    if (action.showDeniedGuidance) {
      // Already blocked at the OS — keep the dialog open and explain, rather than
      // closing as if it worked.
      setDenied(true);
      setBusy(false);
      return;
    }

    // Subscription sync is best-effort background work — don't block the UI on a
    // push-service round-trip (or a service worker that isn't ready yet).
    if (action.unsubscribe) {
      void unsubscribeFromPush();
    }
    if (action.subscribe) {
      void subscribeForPush();
    }

    setBusy(false);
    onClose();
  }

  function deny() {
    // Remember the user's toggle choices, but never touch the OS prompt.
    setPrefs(prefs);
    trackEvent("notif.explainer.denied", { surface });
    onClose();
  }

  return (
    <div
      data-testid="notification-explainer-backdrop"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-explainer-title"
        data-testid="notification-explainer"
        className="w-[min(24rem,92vw)] rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id="notification-explainer-title"
          className="text-base font-semibold text-gray-900"
        >
          Enable notifications?
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          Choose what you&apos;d like to be notified about.
        </p>

        <div className="mt-4">
          <NotificationToggleList prefs={prefs} onChange={change} />
        </div>

        {denied && (
          <div className="mt-4">
            <NotificationDeniedGuidance />
          </div>
        )}

        {needsInstall && (
          <div className="mt-4">
            <NotificationInstallGuidance />
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            data-testid="notif-explainer-deny"
            onClick={deny}
            disabled={busy}
            className="min-h-11 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
          >
            Deny
          </button>
          <button
            type="button"
            data-testid="notif-explainer-allow"
            onClick={allow}
            disabled={busy || denied || needsInstall}
            className="min-h-11 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}
