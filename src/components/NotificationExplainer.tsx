"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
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

  // Move focus into the modal, trap Tab, restore focus on close. `strict`: the
  // scrim blocks pointers, so focus reaching UNDER it (programmatic, or an
  // assistive tech that ignores aria-modal) must be pulled back too — an Orca
  // session once played audio straight through the scrim
  // (docs/screen-reader-experience.md gap 3).
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, { strict: true });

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
    <>
      <div data-testid="notification-explainer-backdrop" className="scrim" data-haptic="hard" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-explainer-title"
        data-testid="notification-explainer"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="notification-explainer-title" className="sheet-title">
          Enable notifications?
        </h2>
        <p style={{ marginTop: 2, fontSize: 14, color: "var(--muted)" }}>
          Choose what you&apos;d like to be notified about.
        </p>

        <div style={{ marginTop: 16 }}>
          <NotificationToggleList prefs={prefs} onChange={change} />
        </div>

        {denied && (
          <div style={{ marginTop: 16 }}>
            <NotificationDeniedGuidance />
          </div>
        )}

        {needsInstall && (
          <div style={{ marginTop: 16 }}>
            <NotificationInstallGuidance />
          </div>
        )}

        <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button type="button" data-testid="notif-explainer-deny" onClick={deny} disabled={busy} className="btn btn-ghost">
            Deny
          </button>
          <button
            type="button"
            data-testid="notif-explainer-allow"
            onClick={allow}
            disabled={busy || denied || needsInstall}
            className="btn btn-brass"
          >
            Allow
          </button>
        </div>
      </div>
    </>
  );
}
