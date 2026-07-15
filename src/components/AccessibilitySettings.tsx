"use client";

import { useEffect, useState } from "react";
import Toggle from "./Toggle";
import { getSrGapsEnabled, setSrGapsEnabled } from "@/lib/sr-gaps-flag";
import { trackEvent } from "@/lib/telemetry";

// The ACCESSIBILITY section of Settings. Today it holds one on-device flag —
// "Screen reader gaps" — that gates the small silent gap the TTS player injects
// between paragraphs (the "SR hold" beat), so it doesn't overlap with a screen
// reader announcing the paragraph. Default OFF.
//
// Row anatomy mirrors the Features section (title + description + on/off switch).
// There's no OS permission to defer, so there's no Save button: flipping the
// toggle persists to localStorage immediately, matching the "on-device only" intent.
export default function AccessibilitySettings() {
  // Start OFF so SSR and the first client render agree (default is OFF and
  // localStorage can't be read during render); the stored value is read on mount.
  const [srGapsEnabled, setSrGapsEnabledState] = useState(false);

  useEffect(() => {
    // Wrapped in a function (not a bare setState call) to satisfy
    // react-hooks/set-state-in-effect, mirroring FeatureSettings.
    const load = () => setSrGapsEnabledState(getSrGapsEnabled());
    load();
  }, []);

  function toggle(next: boolean) {
    setSrGapsEnabledState(next);
    setSrGapsEnabled(next);
    trackEvent("settings.changed", { setting: "gaps" });
  }

  return (
    <div
      data-testid="accessibility-settings"
      style={{ display: "flex", flexDirection: "column", gap: 16, padding: 15 }}
    >
      <ul style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <li
          data-testid="accessibility-type-sr-gaps"
          style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}
        >
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: 15, fontFamily: "var(--font-display)", color: "var(--ink)" }}>
              Screen reader gaps
            </p>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
              Adds a small silent gap between paragraphs when reading aloud to minimize overlap with accessibility applications
            </p>
          </div>
          <Toggle
            checked={srGapsEnabled}
            onChange={toggle}
            label="Screen reader gaps"
            testid="accessibility-toggle-sr-gaps"
          />
        </li>
      </ul>
    </div>
  );
}
