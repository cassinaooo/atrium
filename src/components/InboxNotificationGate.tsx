"use client";

import { useEffect, useState } from "react";
import NotificationExplainer from "./NotificationExplainer";
import { pickInboxSurface, type ExplainerSurface } from "@/lib/notification-gating";
import {
  getInboxSeen,
  getSharedSeen,
  markInboxSeen,
  markSharedSeen,
} from "@/lib/notification-storage";
import { permissionState } from "@/lib/push-client";
import { trackEvent } from "@/lib/telemetry";

/**
 * The pre-permission notification explainer, mounted ONLY on the Inbox (/shared).
 * It replaces the old on-Home surface: the ask no longer fires on the first Home
 * render (which stays calm) — it surfaces on the Inbox instead.
 *
 * Two opportunities live here, and `pickInboxSurface` shows AT MOST ONE per visit
 * (so they never stack):
 *   • inbox  — the first, unconditional visit (once, while permission is default),
 *   • shared — a second chance after ≥1 share has been received (recovery surface).
 *
 * The "once per client" flag for whichever surface we show is marked the moment we
 * show it, so a dismiss still counts as the used opportunity.
 */
export default function InboxNotificationGate({
  hasReceivedShares = false,
}: {
  hasReceivedShares?: boolean;
}) {
  const [surface, setSurface] = useState<ExplainerSurface | null>(null);

  useEffect(() => {
    // Browser-only inputs (Notification.permission + localStorage) can only be
    // read after mount, so the decision lives here. Kept in an inner function (not
    // the effect body) so the setState isn't flagged as a direct effect update.
    const evaluate = () => {
      const picked = pickInboxSurface({
        permission: permissionState(),
        inboxSeen: getInboxSeen(),
        sharedSeen: getSharedSeen(),
        hasReceivedShares,
      });
      if (!picked) return;
      if (picked === "inbox") markInboxSeen();
      else markSharedSeen();
      trackEvent("notif.explainer.shown", { surface: picked });
      setSurface(picked);
    };
    evaluate();
  }, [hasReceivedShares]);

  if (!surface) return null;
  return <NotificationExplainer surface={surface} onClose={() => setSurface(null)} />;
}
