// The ONE client seam that touches the browser's PWA-install surface: the
// `beforeinstallprompt` event (Android / desktop Chromium), `appinstalled`, and
// standalone/iOS detection. UI (InstallPrompt, BootPrompts, InstallSettings) reads
// install availability through here so the navigator/window pokes live in one place
// — the pure rules live in install-platform.ts / install-gating.ts.
//
// `beforeinstallprompt` fires once, early, and only when the browser deems the app
// installable (and engagement criteria are met). We MUST `preventDefault()` it and
// stash the event so our own UI can replay it later via prompt(). It also can only
// be prompt()'d once, so we drop it after use.

import { recordInstalled } from "./install-gating";
import { setInstallState } from "./install-storage";
import { installMethod, isIosSafari as isIosSafariUa, type InstallMethod } from "./install-platform";
import { breadcrumb, trackEvent } from "./telemetry";

// Minimal shape of the (non-standard, Chromium-only) event.
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

let registered = false;

// Wired once from instrumentation-client (pre-hydration) so the event — which can
// fire before any React mounts — is never missed.
export function registerInstall(): void {
  if (typeof window === "undefined" || registered) return;
  registered = true;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    breadcrumb("install", "beforeinstallprompt");
    emit();
  });

  // The native install completed (browser banner, our prompt, or OS). Persist it
  // so we never auto-prompt again, and let the UI react. (lifecycle.ts separately
  // emits the app.installed product event.)
  window.addEventListener("appinstalled", () => {
    deferred = null;
    setInstallState(recordInstalled());
    breadcrumb("install", "appinstalled");
    emit();
  });
}

// Subscribe to install-availability changes (event arrives late, or is consumed).
export function subscribeInstall(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function hasDeferredPrompt(): boolean {
  return deferred !== null;
}

// iOS Safari, including iPadOS Safari that reports itself as a Mac with touch.
function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  // iPadOS-as-Mac: treat a touch Mac running WebKit as iOS Safari for the guide.
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return isIosSafariUa(ua) || (iPadOS && /Safari/.test(ua));
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mql =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return Boolean(mql) || iosStandalone;
}

// The install method available to THIS client right now (browser-reading; safe
// after mount). Drives both eligibility (canInstall) and which UI to show.
export function detectInstallMethod(): InstallMethod {
  return installMethod({
    isStandalone: isStandalone(),
    hasDeferredPrompt: hasDeferredPrompt(),
    isIosSafari: isIosSafari(),
  });
}

export type NativePromptResult = "accepted" | "dismissed" | "unavailable";

// Replay the captured beforeinstallprompt → the OS install chooser. Resolves to
// the user's choice; "unavailable" if there is no event to prompt (or it threw).
// The event is single-use, so it's cleared regardless of outcome.
export async function promptNativeInstall(): Promise<NativePromptResult> {
  const d = deferred;
  if (!d) return "unavailable";
  deferred = null;
  emit();
  try {
    await d.prompt();
    const { outcome } = await d.userChoice;
    trackEvent("install.choice", { outcome });
    return outcome;
  } catch {
    return "unavailable";
  }
}
