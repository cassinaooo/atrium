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
    <ul className="flex flex-col gap-4">
      {NOTIFICATION_TYPES.map((t) => (
        <li
          key={t.key}
          data-testid={`notif-type-${t.key}`}
          className="flex items-start justify-between gap-3"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900">{t.title}</p>
            <p className="text-xs text-gray-500">{t.description}</p>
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
