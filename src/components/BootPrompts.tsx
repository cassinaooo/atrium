"use client";

import { useEffect, useState } from "react";
import InstallPrompt from "./InstallPrompt";
import NotificationExplainerGate from "./NotificationExplainerGate";
import { pickBootPrompt, type BootPrompt } from "@/lib/boot-prompt";
import { installEligible } from "@/lib/install-gating";
import { getInstallState } from "@/lib/install-storage";
import {
  detectInstallMethod,
  isStandalone,
  subscribeInstall,
} from "@/lib/install-client";
import { shouldShowExplainer } from "@/lib/notification-gating";
import { getHomeSeen, getSharedSeen } from "@/lib/notification-storage";
import { permissionState } from "@/lib/push-client";

// The single boot-time prompt orchestrator on Home. Replaces a bare
// NotificationExplainerGate so the install prompt and the notification explainer
// can never stack: pickBootPrompt() chooses AT MOST ONE per launch (install-first).
// Whichever is picked is rendered; the other waits for the next eligible boot.
//
// `beforeinstallprompt` can land a beat after mount (engagement heuristic), so we
// re-evaluate on the install-store change — but only until a choice is locked in
// for this launch, keeping the "one prompt per boot" guarantee.
export default function BootPrompts() {
  const [pick, setPick] = useState<BootPrompt | "done">(null);
  const [method, setMethod] = useState<"native" | "ios-guide">("native");

  useEffect(() => {
    if (pick !== null) return; // already decided / shown this launch

    const evaluate = () => {
      const m = detectInstallMethod();
      const iEligible = installEligible({
        state: getInstallState(),
        isStandalone: isStandalone(),
        canInstall: m !== "none",
        now: Date.now(),
      });
      const nEligible = shouldShowExplainer({
        surface: "home",
        permission: permissionState(),
        homeSeen: getHomeSeen(),
        sharedSeen: getSharedSeen(),
        hasReceivedShares: false,
      });
      const choice = pickBootPrompt({ installEligible: iEligible, notifEligible: nEligible });
      if (choice === "install") {
        // m is "native" or "ios-guide" here (canInstall was true).
        setMethod(m === "ios-guide" ? "ios-guide" : "native");
        setPick("install");
      } else if (choice === "notif") {
        setPick("notif");
      }
    };

    evaluate();
    const unsub = subscribeInstall(evaluate);
    return unsub;
  }, [pick]);

  if (pick === "install") {
    return <InstallPrompt method={method} surface="boot" onClose={() => setPick("done")} />;
  }
  if (pick === "notif") {
    // The gate self-manages its once-per-client marking + modal.
    return <NotificationExplainerGate surface="home" />;
  }
  return null;
}
