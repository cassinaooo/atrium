"use client";

import { useEffect } from "react";
import { permissionState, subscribeForPush } from "@/lib/push-client";

/**
 * Keeps this browser's Web Push subscription in sync. The OS permission prompt is
 * now requested explicitly — from the pre-permission explainer or Settings → Save
 * (see NotificationExplainer / NotificationSettings) — never on load. So this only
 * RE-SYNCS: if the user already granted notifications on a previous visit, make
 * sure a live subscription exists on the server. No-ops otherwise. Renders nothing.
 */
export default function PushRegistrar() {
  useEffect(() => {
    if (permissionState() === "granted") {
      void subscribeForPush();
    }
  }, []);

  return null;
}
