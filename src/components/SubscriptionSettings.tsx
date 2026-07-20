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
  freeReason: "demo-expired" | "trial-ended" | null;
  paymentStatus: string;
  cancelable: boolean;
  trialEndsAt: string | null;
  cancelAtPeriodEnd?: boolean;
  periodEndsAt?: string | null;
}

const TIER_LABEL: Record<Status["tier"], string> = {
  demo: "Demo: Full access",
  trial: "Trial",
  full: "Subscribed",
  free: "Free: Limited features",
};

function statusLabel(s: Status): string {
  if (s.paymentStatus === "gift") return "Complimentary: Full access";
  if (s.paymentStatus === "failure") return "Payment issue: Update your card";
  return TIER_LABEL[s.tier] ?? s.tier;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

// The one-line explanation under the status: what the current state MEANS and
// what happens next. Added after pairwise J8: a successful Unsubscribe left the
// section byte-identical to before (payment_status stays `regular` until the
// period-end webhook), so the cancel looked like it silently failed.
function statusDetail(s: Status): string | null {
  if (s.paymentStatus === "gift") return null;
  if (s.paymentStatus === "failure") return "Your access continues while we retry your card.";
  if (s.cancelAtPeriodEnd)
    return s.periodEndsAt
      ? `Cancellation scheduled. You keep access until ${fmtDate(s.periodEndsAt)}.`
      : "Cancellation scheduled. You keep access until the end of the billing period.";
  switch (s.tier) {
    case "trial":
      return s.trialEndsAt ? `First charge on ${fmtDate(s.trialEndsAt)}.` : null;
    case "full":
      return s.periodEndsAt ? `Renews ${fmtDate(s.periodEndsAt)}.` : null;
    case "demo":
      return "Subscribe to keep everything after the demo.";
    case "free":
      return s.freeReason === "trial-ended"
        ? "Your subscription has ended. Resubscribe to keep listening."
        : "Your demo has ended. Subscribe to keep listening.";
    default:
      return null;
  }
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

  // Dunning recovery: open the hosted Stripe Billing Portal to update the card
  // (and pay the open invoice). The webhooks flow the recovery back to `regular`.
  async function updateCard() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/stripe/portal", { method: "POST" });
      if (!res.ok) throw new Error("portal failed");
      const { url } = (await res.json()) as { url: string };
      window.location.href = url; // navigates away; no need to reset busy
    } catch {
      setError("Couldn't open the billing page. Try again.");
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

      {status && statusDetail(status) && (
        <p data-testid="subscription-detail" style={{ fontSize: 13, color: "var(--ink-soft)", margin: 0 }}>
          {statusDetail(status)}
        </p>
      )}

      {error && (
        <p role="alert" style={{ color: "var(--danger, #b3261e)", fontSize: 13, margin: 0 }}>
          {error}
        </p>
      )}

      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        {status?.paymentStatus === "failure" && (
          <button
            type="button"
            data-testid="subscription-update-card"
            onClick={updateCard}
            disabled={busy}
            className="btn btn-brass"
          >
            Update card
          </button>
        )}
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
