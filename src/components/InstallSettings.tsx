"use client";

import { useEffect, useState } from "react";
import InstallPrompt from "./InstallPrompt";
import {
  detectInstallMethod,
  isStandalone,
  subscribeInstall,
} from "@/lib/install-client";
import type { InstallMethod } from "@/lib/install-platform";

// Settings → App section. An on-demand entry into the install flow so a user who
// dismissed (or even denied) the boot prompt can still install later — this button
// bypasses the cooldown/never gate entirely (it's an explicit, manual request).
//
// State is reactive (subscribeInstall): a late beforeinstallprompt turns an inert
// "open in your browser" hint into a working Install button without a reload.
export default function InstallSettings() {
  const [installed, setInstalled] = useState(false);
  const [method, setMethod] = useState<InstallMethod>("none");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // Defined inside the effect (browser-only reads) so the synchronous setState
    // isn't flagged as a render-phase update.
    const evaluate = () => {
      setInstalled(isStandalone());
      setMethod(detectInstallMethod());
    };
    evaluate();
    return subscribeInstall(evaluate);
  }, []);

  return (
    <div data-testid="install-settings" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 15 }}>
      <div className="setting-row" style={{ gap: 12 }}>
        <span style={{ flex: 1, fontSize: 14, color: "var(--ink-soft)" }}>
          {installed
            ? "Reader is installed on this device."
            : "Add Reader to your device for a full-screen, app-like experience."}
        </span>

        {installed ? (
          <span data-testid="install-status" style={{ fontSize: 13, color: "var(--accent)" }}>
            Installed
          </span>
        ) : method === "none" ? (
          // Not standalone, but no install method here (e.g. a non-Safari iOS
          // browser, or a desktop browser without the event). Explain rather than
          // show a button that does nothing.
          <span data-testid="install-status" style={{ fontSize: 12, color: "var(--muted)", maxWidth: 150, textAlign: "right" }}>
            Open in Chrome (Android) or Safari (iOS) to install.
          </span>
        ) : (
          <button
            type="button"
            data-testid="install-open"
            onClick={() => setOpen(true)}
            className="btn btn-brass"
          >
            {method === "ios-guide" ? "How to install" : "Install"}
          </button>
        )}
      </div>

      {open && method !== "none" && (
        <InstallPrompt
          method={method === "ios-guide" ? "ios-guide" : "native"}
          surface="settings"
          onClose={() => {
            setOpen(false);
            setInstalled(isStandalone());
            setMethod(detectInstallMethod());
          }}
        />
      )}
    </div>
  );
}
