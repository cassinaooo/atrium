"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { useConfirm } from "@/context/ConfirmProvider";
import { startCheckout } from "@/lib/subscribe-client";

// Settings → Subscription. Shows the current tier/status and the one relevant
// action: Subscribe (no active subscription) or Unsubscribe (a real Stripe sub).
// Unsubscribe is one simple confirm; paying users keep access to period end,
// trials drop to free immediately — the server decides which.

interface Status {
  tier: "demo" | "free" | "trial" | "full";
  paymentStatus: string;
  cancelable: boolean;
  trialEndsAt: string | null;
}

const TIER_LABEL: Record<Status["tier"], string> = {
  demo: "Demo — full access",
  trial: "Free trial",
  full: "Subscribed",
  free: "Free — limited features",
};

function statusLabel(s: Status): string {
  if (s.paymentStatus === "gift") return "Complimentary — full access";
  if (s.paymentStatus === "failure") return "Payment issue — please update your card";
  return TIER_LABEL[s.tier] ?? s.tier;
}

export default function SubscriptionSettings() {
  const confirm = useConfirm();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/subscription");
      if (res.ok) setStatus(await res.json());
    } catch {
      /* leave status null → the section just shows a dash */
    }
  }, []);

  // Initial fetch — inline async so the setState follows an await (not a
  // synchronous set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/subscription");
        if (res.ok && !cancelled) setStatus(await res.json());
      } catch {
        /* leave status null */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function subscribe() {
    setBusy(true);
    setError(null);
    try {
      await startCheckout(); // navigates to Stripe on success
    } catch {
      setError("Couldn't start checkout — try again.");
      setBusy(false);
    }
  }

  async function unsubscribe() {
    const ok = await confirm({
      title: "Cancel your subscription?",
      message: "You'll keep access until the end of your current billing period.",
      confirmLabel: "Unsubscribe",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/stripe/unsubscribe", { method: "POST" });
      if (!res.ok) throw new Error("cancel failed");
      await load();
    } catch {
      setError("Couldn't cancel — try again.");
    } finally {
      setBusy(false);
    }
  }

  const canSubscribe =
    status && (status.paymentStatus === "none" || status.paymentStatus === "unsubscribed");

  return (
    <div data-testid="subscription-settings" style={{ display: "flex", flexDirection: "column", gap: 14, padding: 15 }}>
      <div className="setting-row" style={{ justifyContent: "space-between" }}>
        <span style={{ fontSize: 14, color: "var(--ink-soft)" }}>Status</span>
        <span data-testid="subscription-status" style={{ fontSize: 14, fontWeight: 600 }}>
          {status ? statusLabel(status) : "—"}
        </span>
      </div>

      {error && (
        <p role="alert" style={{ color: "var(--danger, #b3261e)", fontSize: 13, margin: 0 }}>
          {error}
        </p>
      )}

      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        {canSubscribe && (
          <button
            type="button"
            data-testid="subscription-subscribe"
            onClick={subscribe}
            disabled={busy}
            className="btn btn-brass"
          >
            Subscribe
          </button>
        )}
        {status?.cancelable && (
          <button
            type="button"
            data-testid="subscription-unsubscribe"
            onClick={unsubscribe}
            disabled={busy}
            className="btn btn-ghost"
          >
            Unsubscribe
          </button>
        )}
      </div>
    </div>
  );
}
