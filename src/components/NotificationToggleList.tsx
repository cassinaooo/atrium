"use client";

import { NOTIFICATION_TYPES, type NotificationPrefs } from "@/lib/notification-types";
import Toggle from "./Toggle";

// The per-type list of notification toggles. Shared verbatim by the Settings
// card and the pre-permission explainer so the two always agree. Data-driven off
// NOTIFICATION_TYPES — adding a type needs no change here.
export default function NotificationToggleList({
  prefs,
  onChange,
}: {
  prefs: NotificationPrefs;
  onChange: (key: string, next: boolean) => void;
}) {
  return (
    <ul style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {NOTIFICATION_TYPES.map((t) => (
        <li
          key={t.key}
          data-testid={`notif-type-${t.key}`}
          style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}
        >
          <div style={{ minWidth: 0 }}>
            <p style={{ fontSize: 15, fontFamily: "var(--font-display)", color: "var(--ink)" }}>{t.title}</p>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>{t.description}</p>
          </div>
          <Toggle
            checked={prefs[t.key] !== false}
            onChange={(next) => onChange(t.key, next)}
            label={t.title}
            testid={`notif-toggle-${t.key}`}
          />
        </li>
      ))}
    </ul>
  );
}
