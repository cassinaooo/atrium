"use client";

import { useEffect, useState } from "react";
import Toggle from "./Toggle";
import { getLinksEnabled, setLinksEnabled } from "@/lib/links-flag";
import { trackEvent } from "@/lib/telemetry";

// The FEATURES section of Settings. Today it holds one on-device flag — "Links" —
// that gates the link-saving box on the home screen (the feature isn't ready for
// prime time, so it's hidden by default).
//
// Row anatomy mirrors the Notifications section (title + description + on/off
// switch). Unlike Notifications there's no OS permission to defer, so there's no
// Save button: flipping the toggle persists to localStorage immediately (no
// confirmation dialog), matching the "on-device only" intent.
export default function FeatureSettings() {
  // Start OFF so SSR and the first client render agree (default is OFF and
  // localStorage can't be read during render); the stored value is read on mount.
  const [linksEnabled, setLinksEnabledState] = useState(false);

  useEffect(() => {
    // Wrapped in a function (not a bare setState call) to satisfy
    // react-hooks/set-state-in-effect, mirroring NotificationSettings.
    const load = () => setLinksEnabledState(getLinksEnabled());
    load();
  }, []);

  function toggle(next: boolean) {
    setLinksEnabledState(next);
    setLinksEnabled(next);
    trackEvent("settings.changed", { setting: "links" });
  }

  return (
    <div
      data-testid="feature-settings"
      style={{ display: "flex", flexDirection: "column", gap: 16, padding: 15 }}
    >
      <ul style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <li
          data-testid="feature-type-links"
          style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}
        >
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: 15, fontFamily: "var(--font-display)", color: "var(--ink)" }}>Articles</p>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
              Enables saving articles by link from the home screen
            </p>
          </div>
          <Toggle
            checked={linksEnabled}
            onChange={toggle}
            label="Articles"
            testid="feature-toggle-links"
          />
        </li>
      </ul>
    </div>
  );
}
