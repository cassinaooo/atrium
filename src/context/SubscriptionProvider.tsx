"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { SubscriptionState } from "@/lib/subscription";
import { canUseAudio, canRefine } from "@/lib/subscription";
import { paywallKind, type PaywallKind } from "@/lib/paywall";
import { trackEvent } from "@/lib/telemetry";
import PaywallModal from "@/components/PaywallModal";

// Trigger for a paywall — a session start, or a blocked Play / Refine attempt.
type PaywallTrigger = "session" | "play" | "refine";

interface SubscriptionContextValue {
  state: SubscriptionState;
  canPlay: boolean;
  canRefine: boolean;
  /** Gate a Play/Refine attempt. Returns true when allowed; when the user is on
   *  `free` it shows the paywall (trigger = the action) and returns false. */
  requireAccess: (action: "play" | "refine") => boolean;
  /** Open the paywall explicitly (e.g. from a Settings "Subscribe" button). */
  openPaywall: () => void;
}

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

// Once-per-app-load flag so the session paywall shows on entry but not on every
// client navigation (the provider stays mounted in the root layout).
const SESSION_KEY = "paywall.session.shown";
// One-time flag so the demo→free crossing emits subscription.demo_ended once.
const DEMO_ENDED_KEY = "subscription.demo_ended.seen";

function sessionAlreadyShown(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return false;
  }
}
function markSessionShown(): void {
  try {
    sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    /* private mode — worst case the popup shows again next navigation */
  }
}

// Owns the app-wide paywall. Seeded from the server-derived subscription state so
// the first client render already knows the tier (no flash of gated UI). Shows the
// right popup (demo-ended vs trial-ended) at session start for a `free` user, and
// again if they try to Play or Refine.
export function SubscriptionProvider({
  initial,
  children,
}: {
  initial: SubscriptionState;
  children: React.ReactNode;
}) {
  const [state] = useState<SubscriptionState>(initial);
  const [modal, setModal] = useState<PaywallKind | null>(null);
  const shownThisMount = useRef(false);

  const canPlay = canUseAudio(state);
  const canRefineNow = canRefine(state);

  const show = useCallback((kind: PaywallKind, trigger: PaywallTrigger) => {
    trackEvent("subscription.paywall_shown", { kind, trigger });
    setModal(kind);
  }, []);

  // Session-start popup for a free user, plus the one-time demo_ended signal.
  useEffect(() => {
    if (shownThisMount.current) return;
    shownThisMount.current = true;
    const kind = paywallKind(state);
    if (!kind) return;

    // Emit the demo→free crossing once (demo-expired free users).
    if (kind === "demo") {
      try {
        if (localStorage.getItem(DEMO_ENDED_KEY) !== "1") {
          localStorage.setItem(DEMO_ENDED_KEY, "1");
          trackEvent("subscription.demo_ended");
        }
      } catch {
        /* ignore storage errors */
      }
    }

    if (!sessionAlreadyShown()) {
      markSessionShown();
      // Defer the modal-open out of the effect's synchronous body (avoids the
      // set-state-in-effect cascade; the popup is a session-start side effect).
      queueMicrotask(() => show(kind, "session"));
    }
  }, [state, show]);

  const requireAccess = useCallback(
    (action: "play" | "refine") => {
      const allowed = action === "play" ? canPlay : canRefineNow;
      if (allowed) return true;
      const kind = paywallKind(state) ?? "demo";
      show(kind, action);
      return false;
    },
    [canPlay, canRefineNow, state, show]
  );

  const openPaywall = useCallback(() => {
    show(paywallKind(state) ?? "demo", "session");
  }, [state, show]);

  return (
    <SubscriptionContext.Provider
      value={{ state, canPlay, canRefine: canRefineNow, requireAccess, openPaywall }}
    >
      {children}
      {modal && <PaywallModal kind={modal} onDismiss={() => setModal(null)} />}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription(): SubscriptionContextValue {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error("useSubscription must be used within SubscriptionProvider");
  return ctx;
}
