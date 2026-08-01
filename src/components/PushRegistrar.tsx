"use client";

import { useEffect } from "react";
import { permissionState, subscribeForPush } from "@/lib/push-client";

/**
 * Keeps this browser's Web Push subscription in sync. The OS permission prompt is
 * now requested explicitly — from the pre-permission explainer or Settings → Save
 * (see NotificationExplainer / NotificationSettings) — never on load. So this only
 * RE-SYNCS: if the user already granted notifications on a previous visit, make
 * sure a live subscription exists on the server. No-ops otherwise. Renders nothing.
 *
 * `signedIn` gates the whole thing: this sits in the ROOT layout, so it also mounts
 * on the signed-out shell (the login page), where a returning user who granted
 * notifications on an earlier visit still reports `granted`. A subscription is
 * stored PER USER, so persisting one without a session can only 401 — which
 * apiFetch captures as a Sentry error, twice (once for the request, once for the
 * push-specific context). Nothing to sync until we know who this is.
 */
export default function PushRegistrar({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    if (!signedIn) return;
    if (permissionState() === "granted") {
      void subscribeForPush();
    }
  }, [signedIn]);

  return null;
}
