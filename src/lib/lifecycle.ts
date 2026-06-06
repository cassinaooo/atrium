// App lifecycle + connectivity instrumentation. Wired from instrumentation-client
// once per page load. These are the events that give the device-only bugs their
// context:
//   - foreground/background (visibilitychange) and the Page Lifecycle freeze/
//     resume the OS fires when it freezes/thaws a backgrounded page — the literal
//     trigger behind the gapless-audio drop. As breadcrumbs they show up in the
//     trail of any later audio error in Sentry.
//   - online/offline transitions as events, so we can size how often disconnection
//     actually bites before investing in offline-PWA functionality.
//   - app.launched / app.installed for PWA usage (standalone vs browser tab).
import { trackEvent, breadcrumb } from "@/lib/telemetry";

// 'standalone' (installed PWA) vs 'browser'. iOS Safari predates display-mode in
// some versions, so fall back to the legacy navigator.standalone flag.
function displayMode(): string {
  if (typeof window === "undefined") return "unknown";
  const modes = ["standalone", "minimal-ui", "fullscreen"];
  for (const m of modes) {
    if (window.matchMedia?.(`(display-mode: ${m})`)?.matches) return m;
  }
  if ((window.navigator as { standalone?: boolean })?.standalone) return "standalone";
  return "browser";
}

function isStandalone(): boolean {
  return displayMode() !== "browser";
}

export function registerLifecycle(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  // Launch — once per load. standalone + connectivity tell us PWA-install ratio
  // and starting network state.
  trackEvent("app.launched", { standalone: isStandalone(), displayMode: displayMode(), online: navigator.onLine });

  // Foreground / background.
  document.addEventListener("visibilitychange", () => {
    breadcrumb("lifecycle", "visibility", { state: document.visibilityState });
  });

  // Page Lifecycle API (Chromium): the OS froze/thawed a backgrounded page. No
  // payload — presence + timing relative to an audio error is the signal.
  document.addEventListener("freeze", () => breadcrumb("lifecycle", "freeze"));
  document.addEventListener("resume", () => breadcrumb("lifecycle", "resume"));

  // bfcache enter/leave.
  window.addEventListener("pagehide", (e) =>
    breadcrumb("lifecycle", "pagehide", { persisted: (e as PageTransitionEvent).persisted })
  );
  window.addEventListener("pageshow", (e) =>
    breadcrumb("lifecycle", "pageshow", { persisted: (e as PageTransitionEvent).persisted })
  );

  // Connectivity — breadcrumb for context + event to measure frequency.
  window.addEventListener("offline", () => {
    breadcrumb("lifecycle", "offline");
    trackEvent("app.offline");
  });
  window.addEventListener("online", () => {
    breadcrumb("lifecycle", "online");
    trackEvent("app.online");
  });

  // PWA install accepted.
  window.addEventListener("appinstalled", () => {
    trackEvent("app.installed", { displayMode: displayMode() });
  });
}
