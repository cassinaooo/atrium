"use client";

import { useEffect, useState } from "react";
import NotificationExplainer from "./NotificationExplainer";
import {
  shouldShowExplainer,
  type ExplainerSurface,
} from "@/lib/notification-gating";
import {
  getHomeSeen,
  getSharedSeen,
  markHomeSeen,
  markSharedSeen,
} from "@/lib/notification-storage";
import { permissionState } from "@/lib/push-client";
import { trackEvent } from "@/lib/telemetry";

/**
 * Decides whether to surface the pre-permission explainer on a given screen and,
 * if so, renders it once. Mounted on Home (surface="home") and inside the Shared
 * tab (surface="shared", passing whether ≥1 share was received). The "once per
 * client" flag is marked the moment we show it, so a dismiss still counts as the
 * used opportunity.
 */
export default function NotificationExplainerGate({
  surface,
  hasReceivedShares = false,
}: {
  surface: ExplainerSurface;
  hasReceivedShares?: boolean;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // Browser-only inputs (Notification.permission + localStorage) can only be
    // read after mount, so the decision lives here rather than in render.
    const evaluate = () => {
      const show = shouldShowExplainer({
        surface,
        permission: permissionState(),
        homeSeen: getHomeSeen(),
        sharedSeen: getSharedSeen(),
        hasReceivedShares,
      });
      if (!show) return;
      if (surface === "home") markHomeSeen();
      else markSharedSeen();
      trackEvent("notif.explainer.shown", { surface });
      setOpen(true);
    };
    evaluate();
  }, [surface, hasReceivedShares]);

  if (!open) return null;
  return <NotificationExplainer surface={surface} onClose={() => setOpen(false)} />;
}
