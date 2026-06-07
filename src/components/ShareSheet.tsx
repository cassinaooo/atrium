"use client";

import { useEffect, useState } from "react";
import { isValidEmail } from "@/lib/share-payload";
import { avatarInitial, firstName } from "@/lib/display-name";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";
import type { ShareTarget } from "@/context/ShareProvider";

type Step = "email" | "confirm" | "done";

interface Recipient {
  email: string;
  exists: boolean;
  name: string | null;
  avatarUrl: string | null;
}

interface RecentRecipient {
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

// Round avatar — the recipient's photo, or a coloured initial fallback.
function Avatar({
  name,
  email,
  src,
  size,
}: {
  name: string | null;
  email: string;
  src: string | null;
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  const initial = avatarInitial(name || email);
  if (src && !failed) {
    return (
      // Plain <img> (not next/image): avatar URLs come from arbitrary providers
      // and we need onError to fall back to the initial.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className="flex-shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <div
      aria-hidden
      style={{ width: size, height: size }}
      className="flex flex-shrink-0 items-center justify-center rounded-full bg-blue-100 font-medium text-blue-700"
    >
      {initial}
    </div>
  );
}

// Bottom-sheet share flow. The email step offers a quick-pick row of recent
// recipients (tap = send straight away, skipping confirm — they're already
// known). A typed email goes through a confirm step that shows the recipient's
// avatar + name (or a "hasn't joined yet" note).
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
  const [recents, setRecents] = useState<RecentRecipient[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailValid = isValidEmail(email);

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/shares/recipients")
      .then((r) => (r.ok ? r.json() : { recipients: [] }))
      .then((d) => {
        if (!cancelled) setRecents(d.recipients ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // POST the share. Shared by both the confirm step and the quick-pick chips.
  async function sendShare(to: { email: string; exists: boolean }): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_type: target.type,
          item_id: target.id,
          recipient_email: to.email,
        }),
      });
      if (!res.ok) throw new Error("share failed");
      // Metadata only: kind of thing shared + whether the recipient had an
      // account. Never the email/content.
      trackEvent("share.sent", { itemType: target.type, recipientExists: to.exists });
      return true;
    } catch {
      setError("Couldn't share — try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Quick-pick: a known recipient — send straight away (skip the confirm step).
  async function shareWithKnown(r: RecentRecipient) {
    if (busy) return;
    if (await sendShare({ email: r.email, exists: true })) {
      setRecipient({ email: r.email, exists: true, name: r.name, avatarUrl: r.avatarUrl });
      setStep("done");
    }
  }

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
      const { exists, name, avatarUrl } = await res.json();
      setRecipient({ email: email.trim(), exists, name, avatarUrl: avatarUrl ?? null });
      setStep("confirm");
    } catch {
      setError("Couldn't look that up — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy || !recipient) return;
    if (await sendShare({ email: recipient.email, exists: recipient.exists })) {
      setStep("done");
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
          <div className="flex flex-col gap-3">
            {recents.length > 0 && (
              <div data-testid="recent-recipients" className="flex flex-col gap-2">
                <span className="text-xs font-medium text-gray-500">Recent</span>
                <div className="flex gap-3 overflow-x-auto pb-1">
                  {recents.map((r) => (
                    <button
                      key={r.email}
                      type="button"
                      data-testid="recent-recipient"
                      title={r.name || r.email}
                      disabled={busy}
                      onClick={() => shareWithKnown(r)}
                      className="flex w-16 flex-shrink-0 flex-col items-center gap-1 disabled:opacity-50"
                    >
                      <Avatar name={r.name} email={r.email} src={r.avatarUrl} size={44} />
                      <span className="w-full truncate text-center text-[11px] text-gray-600">
                        {firstName(r.name) || r.email}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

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
          </div>
        )}

        {step === "confirm" && recipient && (
          <div className="flex flex-col gap-4" data-testid="share-confirm">
            <div className="flex items-center gap-3">
              <Avatar
                name={recipient.name}
                email={recipient.email}
                src={recipient.avatarUrl}
                size={48}
              />
              {recipient.exists ? (
                <p className="text-gray-800" data-testid="share-confirm-name">
                  Share with{" "}
                  <span className="font-semibold">{recipient.name || recipient.email}</span>?
                </p>
              ) : (
                <p className="text-gray-800" data-testid="share-pending-msg">
                  <span className="font-semibold">{recipient.email}</span> hasn&apos;t joined yet.
                  We&apos;ll add this to their stack when they sign in.
                </p>
              )}
            </div>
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
            <div className="flex items-center gap-3">
              <Avatar
                name={recipient.name}
                email={recipient.email}
                src={recipient.avatarUrl}
                size={48}
              />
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
            </div>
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
