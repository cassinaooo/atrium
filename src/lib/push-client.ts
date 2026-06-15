// Client-side Web Push seam: the one place that talks to the browser's
// Notification + PushManager APIs and our /api/push routes. The explainer,
// the settings card, and PushRegistrar all drive push through here so the
// subscribe/unsubscribe/permission logic lives in exactly one spot.
//
// Every step of the lifecycle is instrumented through the telemetry seam
// (breadcrumbs for the trail + captureError on a real failure), because the
// whole path used to be silently swallowed — which is exactly why a prod
// misconfiguration (a PLACEHOLDER VAPID key) created zero subscriptions and
// produced no signal anywhere. Telemetry must never change behaviour: it's
// breadcrumbs + best-effort capture, never a throw.

import { apiFetch } from "./api-fetch";
import { breadcrumb, captureError } from "./telemetry";
import type { PermissionState } from "./notification-gating";
import {
  isValidVapidPublicKey,
  pushPlatform,
  type PushPlatform,
} from "./push-platform";

// Convert a base64url VAPID public key into the byte buffer PushManager expects.
function urlBase64ToUint8Array(base64: string): BufferSource {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) view[i] = raw.charCodeAt(i);
  return view;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

// Is this an iOS device (iPhone/iPad, incl. iPadOS posing as a Mac with touch)?
function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const iDevice = /iPad|iPhone|iPod/.test(ua);
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return iDevice || iPadOS;
}

// Running as an installed PWA (Home Screen / standalone), not a browser tab.
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mql =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  // iOS Safari's legacy flag for Home Screen web apps.
  const iosStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return Boolean(mql) || iosStandalone;
}

/**
 * The effective Web Push availability of this client. Distinguishes an iOS
 * Safari TAB ("needs-install": the Push API only exists in an installed PWA) from
 * a genuinely unsupported browser — so the UI can guide instead of showing a
 * dead toggle. Browser-reading; safe to call after mount.
 */
export function detectPushPlatform(): PushPlatform {
  return pushPlatform({
    hasServiceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    hasPushManager: typeof window !== "undefined" && "PushManager" in window,
    hasNotification: typeof Notification !== "undefined",
    isIos: isIos(),
    isStandalone: isStandalone(),
  });
}

export function permissionState(): PermissionState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission as PermissionState;
}

// Trigger the OS permission prompt. The caller is responsible for only doing this
// on an explicit Save/Allow (never on a toggle). Resolves to the resulting state.
export async function requestPermission(): Promise<PermissionState> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    const result = (await Notification.requestPermission()) as PermissionState;
    breadcrumb("push", "permission.requested", { result });
    return result;
  } catch (err) {
    captureError(err, { stage: "push.requestPermission" });
    return permissionState();
  }
}

// Public VAPID key is served at runtime; absent/invalid → push isn't usable here.
// An invalid-but-present key is a server MISCONFIGURATION (e.g. a placeholder
// value): report it loudly rather than letting it throw downstream in
// urlBase64ToUint8Array inside a swallowed catch (the original prod failure mode).
async function fetchVapidKey(): Promise<string | null> {
  try {
    const res = await apiFetch("/api/push/vapid");
    if (!res.ok) {
      breadcrumb("push", "vapid.fetch_failed", { status: res.status });
      return null;
    }
    const key = ((await res.json()).publicKey as string | null) ?? null;
    if (!key) {
      breadcrumb("push", "vapid.absent");
      return null;
    }
    if (!isValidVapidPublicKey(key)) {
      // Present but malformed — almost certainly a misconfigured env var. This
      // is the bug that silently broke prod; make it a captured error.
      captureError(new Error("VAPID public key is present but malformed"), {
        stage: "push.fetchVapidKey",
        keyLength: key.length,
      });
      return null;
    }
    return key;
  } catch (err) {
    captureError(err, { stage: "push.fetchVapidKey" });
    return null;
  }
}

/**
 * Ensure this browser has a registered push subscription and the server knows
 * about it. Idempotent: reuses an existing subscription. No-ops (returns false)
 * without push support, a configured+valid VAPID key, or granted permission.
 * Each exit/branch leaves a breadcrumb; an unexpected failure is captured.
 */
export async function subscribeForPush(): Promise<boolean> {
  if (!pushSupported()) {
    breadcrumb("push", "subscribe.noop", { reason: "unsupported", platform: detectPushPlatform() });
    return false;
  }
  if (permissionState() !== "granted") {
    breadcrumb("push", "subscribe.noop", { reason: "not_granted", permission: permissionState() });
    return false;
  }
  const publicKey = await fetchVapidKey();
  if (!publicKey) {
    breadcrumb("push", "subscribe.noop", { reason: "no_vapid_key" });
    return false;
  }
  try {
    breadcrumb("push", "subscribe.attempt");
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    const json = typeof sub.toJSON === "function" ? sub.toJSON() : sub;
    const res = await apiFetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(json),
    });
    if (!res.ok) {
      // apiFetch already captured the request failure; add push-specific context.
      captureError(new Error(`push subscribe POST failed (${res.status})`), {
        stage: "push.subscribe.persist",
        status: res.status,
        reused: Boolean(existing),
      });
      return false;
    }
    breadcrumb("push", "subscribe.ok", { reused: Boolean(existing) });
    return true;
  } catch (err) {
    // pushManager.subscribe / serviceWorker.ready can reject (bad key, denied
    // mid-flight, SW gone). Previously swallowed — now reported.
    captureError(err, { stage: "push.subscribe" });
    return false;
  }
}

/**
 * Drop this browser's push subscription, both locally and on the server, so the
 * user stops receiving pushes after turning every type off. Best-effort.
 */
export async function unsubscribeFromPush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      breadcrumb("push", "unsubscribe.noop", { reason: "no_subscription" });
      return;
    }
    const { endpoint } = sub;
    await sub.unsubscribe().catch(() => {});
    await apiFetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    breadcrumb("push", "unsubscribe.ok");
  } catch (err) {
    // best-effort: a failed unsubscribe must not disrupt the app, but record it.
    captureError(err, { stage: "push.unsubscribe" });
  }
}
