"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { PAYWALL_COPY, type PaywallKind } from "@/lib/paywall";
import { startCheckout } from "@/lib/subscribe-client";

// The demo-ended / trial-ended paywall. Same centered modal shell as ConfirmDialog
// (scrim + .dialog), but Subscribe is the primary (brass) action and Dismiss the
// ghost. Copy is the owner's verbatim wording, keyed by `kind`.
export default function PaywallModal({
  kind,
  onDismiss,
}: {
  kind: PaywallKind;
  onDismiss: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = PAYWALL_COPY[kind];

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDismiss();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  async function subscribe() {
    setBusy(true);
    setError(null);
    try {
      await startCheckout(kind); // navigates away on success
    } catch {
      setError("Couldn't start checkout — try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <div data-testid="paywall-backdrop" className="scrim" onClick={onDismiss} />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="paywall-title"
        data-testid={`paywall-${kind}`}
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="paywall-title" data-testid="paywall-title" className="sheet-title">
          {copy.title}
        </h2>
        <p style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
          {copy.body}
        </p>
        {error && (
          <p role="alert" style={{ color: "var(--danger, #b3261e)", fontSize: 13, margin: "0 0 12px" }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button type="button" data-testid="paywall-dismiss" onClick={onDismiss} className="btn btn-ghost">
            Dismiss
          </button>
          <button
            type="button"
            data-testid="paywall-subscribe"
            onClick={subscribe}
            disabled={busy}
            className="btn btn-brass"
          >
            {busy ? "…" : "Subscribe"}
          </button>
        </div>
      </div>
    </>
  );
}
