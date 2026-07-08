"use client";

import { useEffect, useState } from "react";
import InstallPrompt from "./InstallPrompt";
import { pickBootPrompt, type BootPrompt } from "@/lib/boot-prompt";
import { installEligible } from "@/lib/install-gating";
import { getInstallState } from "@/lib/install-storage";
import {
  detectInstallMethod,
  isStandalone,
  subscribeInstall,
} from "@/lib/install-client";
import { usePlayer } from "@/context/PlayerProvider";

// The boot-time prompt orchestrator on Home. It NO LONGER fires on Home render —
// the first Home visit stays calm. The install prompt is now triggered by the
// FIRST PAUSE (usePlayer().hasPausedOnce): the user played something and stopped,
// a natural, engaged moment to ask. The notification explainer moved off Home
// entirely (it lives on the Inbox now — see InboxNotificationGate).
//
// The install eligibility MACHINE is unchanged (installEligible: none→show,
// dismissed→48h cooldown, denied/installed→never); only the trigger moved from
// mount to first-pause. pickBootPrompt still gates it (notif is not a Home
// candidate anymore, so it's install-or-nothing) so a future Home boot prompt can
// be sequenced here rather than mounting itself and colliding.
//
// `beforeinstallprompt` can land a beat after the pause (engagement heuristic), so
// we re-evaluate on the install-store change — but only until a choice is locked
// in for this launch.
export default function BootPrompts() {
  const { hasPausedOnce } = usePlayer();
  const [pick, setPick] = useState<BootPrompt | "done">(null);
  const [method, setMethod] = useState<"native" | "ios-guide">("native");

  useEffect(() => {
    if (!hasPausedOnce) return; // wait for the first pause before asking to install
    if (pick !== null) return; // already decided / shown this launch

    const evaluate = () => {
      const m = detectInstallMethod();
      const iEligible = installEligible({
        state: getInstallState(),
        isStandalone: isStandalone(),
        canInstall: m !== "none",
        now: Date.now(),
      });
      // Notifications are not a Home boot prompt anymore, so they're never eligible
      // here — the sequencer just yields install-or-nothing.
      const choice = pickBootPrompt({ installEligible: iEligible, notifEligible: false });
      if (choice === "install") {
        // m is "native" or "ios-guide" here (canInstall was true).
        setMethod(m === "ios-guide" ? "ios-guide" : "native");
        setPick("install");
      }
    };

    evaluate();
    const unsub = subscribeInstall(evaluate);
    return unsub;
  }, [pick, hasPausedOnce]);

  if (pick === "install") {
    return <InstallPrompt method={method} surface="boot" onClose={() => setPick("done")} />;
  }
  return null;
}
