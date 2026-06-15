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
      className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800"
    >
      <p className="font-medium">Add Reader to your Home Screen to get notifications</p>
      <p className="mt-1 text-blue-700">
        On iPhone &amp; iPad, notifications work only when Reader is installed. In
        Safari, tap the Share button, then{" "}
        <span className="font-medium">Add to Home Screen</span>. Open Reader from
        the new icon and turn notifications on here.
      </p>
    </div>
  );
}
