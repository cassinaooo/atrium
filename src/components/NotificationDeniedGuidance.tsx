"use client";

// Shown when the OS has already DENIED notification permission. Browsers/OSes
// won't let a site re-trigger the permission prompt once denied (the API
// resolves straight to "denied"), and there is no web API to deep-link into the
// browser/OS notification settings. So we can't fix it for the user — we explain
// what happened and where to go, generically (the app runs across browsers and
// as an installed PWA). Never a dead end.
export default function NotificationDeniedGuidance() {
  return (
    <div
      data-testid="notif-denied-guidance"
      role="status"
      className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"
    >
      <p className="font-medium">Notifications are blocked in your device settings</p>
      <p className="mt-1 text-amber-700">
        Your browser or device is blocking notifications for this app, so we can&apos;t
        turn them on from here. To enable them, open the notification settings for
        this app in your browser or system settings and allow notifications, then
        come back.
      </p>
    </div>
  );
}
