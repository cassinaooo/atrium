"use client";

import { useState } from "react";
import { isValidEmail } from "@/lib/share-payload";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";
import type { ShareTarget } from "@/context/ShareProvider";

type Step = "email" | "confirm" | "done";

interface Recipient {
  email: string;
  exists: boolean;
  name: string | null;
}

// Bottom-sheet share flow: enter recipient email → confirm → done. The confirm
// step shows the recipient's display name if they have an account, or a
// "hasn't joined yet" message otherwise — either way it just proceeds.
export default function ShareSheet({
  target,
  onClose,
}: {
  target: ShareTarget;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailValid = isValidEmail(email);

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    if (!emailValid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/shares/recipient?email=${encodeURIComponent(email.trim())}`
      );
      if (!res.ok) throw new Error("lookup failed");
      const { exists, name } = await res.json();
      setRecipient({ email: email.trim(), exists, name });
      setStep("confirm");
    } catch {
      setError("Couldn't look that up — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy || !recipient) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_type: target.type,
          item_id: target.id,
          recipient_email: recipient.email,
        }),
      });
      if (!res.ok) throw new Error("share failed");
      // Metadata only: what kind of thing was shared, and whether the recipient
      // already had an account (pending-claim vs direct). Never the email/content.
      trackEvent("share.sent", { itemType: target.type, recipientExists: recipient.exists });
      setStep("done");
    } catch {
      setError("Couldn't share — try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40"
      data-testid="share-sheet"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-t-2xl bg-white p-5 pb-8 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-gray-300" />

        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Share</h2>
          <button
            type="button"
            data-testid="share-close"
            aria-label="Close"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700"
          >
            ✕
          </button>
        </div>
        <p className="mb-4 truncate text-sm text-gray-500">{target.title}</p>

        {step === "email" && (
          <form onSubmit={lookup} className="flex flex-col gap-3">
            <label htmlFor="share-email" className="text-sm font-medium text-gray-700">
              Recipient email
            </label>
            <input
              id="share-email"
              data-testid="share-email-input"
              type="email"
              inputMode="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              data-testid="share-continue"
              disabled={!emailValid || busy}
              className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
            >
              {busy ? "Checking…" : "Continue"}
            </button>
            {error && <p className="text-sm text-red-600">{error}</p>}
          </form>
        )}

        {step === "confirm" && recipient && (
          <div className="flex flex-col gap-4" data-testid="share-confirm">
            {recipient.exists ? (
              <p className="text-gray-800" data-testid="share-confirm-name">
                Share with{" "}
                <span className="font-semibold">{recipient.name || recipient.email}</span>?
              </p>
            ) : (
              <p className="text-gray-800" data-testid="share-pending-msg">
                <span className="font-semibold">{recipient.email}</span>{" "}
                hasn&apos;t joined yet. We&apos;ll add this to their stack when they
                sign in.
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                data-testid="share-back"
                onClick={() => {
                  setStep("email");
                  setError(null);
                }}
                className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Back
              </button>
              <button
                type="button"
                data-testid="share-submit"
                onClick={submit}
                disabled={busy}
                className="flex-1 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                {busy ? "Sharing…" : "Share"}
              </button>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
          </div>
        )}

        {step === "done" && recipient && (
          <div className="flex flex-col gap-4" data-testid="share-done">
            <p className="text-gray-800">
              {recipient.exists ? (
                <>
                  Shared with{" "}
                  <span className="font-semibold">{recipient.name || recipient.email}</span>.
                </>
              ) : (
                <>
                  We&apos;ll deliver this to{" "}
                  <span className="font-semibold">{recipient.email}</span> when they join.
                </>
              )}
            </p>
            <button
              type="button"
              data-testid="share-done-close"
              onClick={onClose}
              className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
