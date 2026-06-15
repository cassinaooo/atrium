// Client-side Web Push seam: the one place that talks to the browser's
// Notification + PushManager APIs and our /api/push routes. The explainer,
// the settings card, and PushRegistrar all drive push through here so the
// subscribe/unsubscribe/permission logic lives in exactly one spot.

import { apiFetch } from "./api-fetch";
import type { PermissionState } from "./notification-gating";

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

export function permissionState(): PermissionState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission as PermissionState;
}

// Trigger the OS permission prompt. The caller is responsible for only doing this
// on an explicit Save/Allow (never on a toggle). Resolves to the resulting state.
export async function requestPermission(): Promise<PermissionState> {
  if (typeof Notification === "undefined") return "unsupported";
  try {
    return (await Notification.requestPermission()) as PermissionState;
  } catch {
    return permissionState();
  }
}

// Public VAPID key is served at runtime; absent → push isn't configured here.
async function fetchVapidKey(): Promise<string | null> {
  try {
    const res = await apiFetch("/api/push/vapid");
    if (res.ok) return ((await res.json()).publicKey as string | null) ?? null;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Ensure this browser has a registered push subscription and the server knows
 * about it. Idempotent: reuses an existing subscription. No-ops (returns false)
 * without push support, a configured VAPID key, or granted permission.
 */
export async function subscribeForPush(): Promise<boolean> {
  if (!pushSupported() || permissionState() !== "granted") return false;
  const publicKey = await fetchVapidKey();
  if (!publicKey) return false;
  try {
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
    return res.ok;
  } catch {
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
    if (!sub) return;
    const { endpoint } = sub;
    await sub.unsubscribe().catch(() => {});
    await apiFetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
  } catch {
    /* best-effort: a failed unsubscribe must not disrupt the app */
  }
}
