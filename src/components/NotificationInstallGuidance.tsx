"use client";

// Shown on iOS when the app is running in a Safari TAB rather than as an
// installed PWA. iOS exposes the Web Push / Notification APIs ONLY to a web app
// added to the Home Screen (standalone display) — in a tab they're simply
// absent, so subscribing can never work and the OS prompt never appears. There
// is no web API to trigger installation, so we guide the user through Add to
// Home Screen rather than show a toggle that silently does nothing.
export default function NotificationInstallGuidance() {
  return (
    <div
      data-testid="notif-install-guidance"
      role="status"
      style={{ borderRadius: 2, border: "1px solid var(--rule)", background: "var(--surface-2)", padding: 12, fontSize: 14, color: "var(--ink-soft)" }}
    >
      <p style={{ fontWeight: 600, color: "var(--ink)" }}>Add Reader to your Home Screen to get notifications</p>
      <p style={{ marginTop: 4 }}>
        On iPhone &amp; iPad, notifications work only when Reader is installed. In
        Safari, tap the Share button, then{" "}
        <span style={{ fontWeight: 600 }}>Add to Home Screen</span>. Open Reader from
        the new icon and turn notifications on here.
      </p>
    </div>
  );
}
