"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  recordDenied,
  recordDismissed,
  recordInstalled,
} from "@/lib/install-gating";
import { setInstallState } from "@/lib/install-storage";
import { promptNativeInstall } from "@/lib/install-client";
import { trackEvent } from "@/lib/telemetry";

// The install invitation. Centered modal (same .dialog/.scrim shell as the
// notification explainer). Two variants by platform:
//   • native    — Android/desktop Chromium: an "Install" button replays the
//     captured beforeinstallprompt (the real OS chooser). Accept → installed;
//     cancelling the OS chooser is an explicit decline → permanent deny.
//   • ios-guide — iOS Safari: no programmatic prompt exists, so we show the
//     manual Share → "Add to Home Screen" steps.
//
// "Not now" (or backdrop/Esc) = a soft dismiss → 48h cooldown. The iOS guide also
// offers an explicit "Don't show again" → permanent deny (its only deny path,
// since there's no OS signal). The component persists the resulting state itself
// and then calls onClose; the parent (BootPrompts / InstallSettings) just unmounts.
export default function InstallPrompt({
  method,
  surface,
  onClose,
}: {
  method: "native" | "ios-guide";
  surface: "boot" | "settings";
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  // `strict`: first-launch prompt over a scrim — pull back any focus that lands
  // under it (same fix as NotificationExplainer, screen-reader gap 3).
  useFocusTrap(dialogRef, { strict: true });

  useEffect(() => {
    trackEvent("install.prompt.shown", { method, surface });
  }, [method, surface]);

  // Esc = soft dismiss (same affordance as the backdrop).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") dismiss();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Not now" / backdrop / Esc: re-show after the 48h cooldown.
  function dismiss() {
    setInstallState(recordDismissed(Date.now()));
    trackEvent("install.dismissed", { surface, method });
    onClose();
  }

  // iOS "Don't show again": the only explicit-decline path on iOS.
  function deny() {
    setInstallState(recordDenied());
    trackEvent("install.denied", { surface, method, via: "ios-dont-show" });
    onClose();
  }

  // Native: replay the captured beforeinstallprompt → OS chooser.
  async function install() {
    setBusy(true);
    const result = await promptNativeInstall();
    if (result === "accepted") {
      setInstallState(recordInstalled());
      trackEvent("install.accepted", { surface });
    } else if (result === "dismissed") {
      // Cancelling the OS chooser is an explicit decline → never auto-prompt again.
      setInstallState(recordDenied());
      trackEvent("install.denied", { surface, via: "chooser" });
    } else {
      // The event vanished (already installed elsewhere, or browser cleared it):
      // treat as a soft dismiss so we can try again later.
      setInstallState(recordDismissed(Date.now()));
      trackEvent("install.dismissed", { surface, method, via: "unavailable" });
    }
    setBusy(false);
    onClose();
  }

  return (
    <>
      <div data-testid="install-prompt-backdrop" className="scrim" data-haptic="hard" onClick={dismiss} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-prompt-title"
        data-testid="install-prompt"
        data-method={method}
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="install-prompt-title" className="sheet-title">
          Install Reader
        </h2>

        {method === "native" ? (
          <>
            <p style={{ marginTop: 2, fontSize: 14, color: "var(--muted)" }}>
              Add Reader to your device for a full-screen, app-like experience — it
              opens from your home screen and works offline.
            </p>
            <div style={{ marginTop: 20, display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" data-testid="install-dismiss" onClick={dismiss} disabled={busy} className="btn btn-ghost">
                Not now
              </button>
              <button type="button" data-testid="install-accept" onClick={install} disabled={busy} className="btn btn-brass">
                {busy ? "Installing…" : "Install"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p style={{ marginTop: 2, fontSize: 14, color: "var(--muted)" }}>
              Add Reader to your Home Screen for a full-screen, app-like experience.
            </p>
            <ol
              data-testid="install-ios-steps"
              style={{ marginTop: 14, paddingLeft: 18, fontSize: 14, color: "var(--ink-soft)", display: "flex", flexDirection: "column", gap: 8 }}
            >
              <li>
                Tap the <span style={{ fontWeight: 600 }}>Share</span> button in Safari&apos;s
                toolbar.
              </li>
              <li>
                Choose <span style={{ fontWeight: 600 }}>Add to Home Screen</span>.
              </li>
              <li>Open Reader from its new icon.</li>
            </ol>
            <div style={{ marginTop: 20, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <button
                type="button"
                data-testid="install-deny"
                onClick={deny}
                disabled={busy}
                className="btn btn-ghost"
                style={{ border: "none", padding: "8px 4px", color: "var(--muted)", fontSize: 13 }}
              >
                Don&apos;t show again
              </button>
              <button type="button" data-testid="install-dismiss" onClick={dismiss} disabled={busy} className="btn btn-brass">
                Got it
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
