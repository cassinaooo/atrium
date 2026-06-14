"use client";

import { useEffect } from "react";
import { apiFetch } from "@/lib/api-fetch";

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

/**
 * Registers this browser for Web Push so the user gets a notification when
 * someone shares a link/snippet with them. Best-effort + idempotent: no-ops
 * without push support, on a denied permission, or when no VAPID key is
 * configured. Mounted once in the root layout; renders nothing.
 */
export default function PushRegistrar() {
  useEffect(() => {
    let cancelled = false;

    async function register() {
      if (
        typeof window === "undefined" ||
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        typeof Notification === "undefined"
      ) {
        return;
      }

      // Public VAPID key is served at runtime; absent → push isn't configured.
      let publicKey: string | null = null;
      try {
        const res = await apiFetch("/api/push/vapid");
        if (res.ok) publicKey = (await res.json()).publicKey ?? null;
      } catch {
        return;
      }
      if (!publicKey || cancelled) return;

      let permission = Notification.permission;
      if (permission === "default") {
        try {
          permission = await Notification.requestPermission();
        } catch {
          return;
        }
      }
      if (permission !== "granted" || cancelled) return;

      try {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const sub =
          existing ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          }));
        if (cancelled) return;
        const json = typeof sub.toJSON === "function" ? sub.toJSON() : sub;
        await apiFetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(json),
        });
      } catch {
        /* best-effort: a subscription failure must not disrupt the app */
      }
    }

    register();
    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
