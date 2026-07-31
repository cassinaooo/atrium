"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { isValidEmail } from "@/lib/share-payload";
import { avatarInitial, firstName } from "@/lib/display-name";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { Check, Link as LinkIcon, X } from "./atrium-icons";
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
      className="recip"
      style={{ width: size, height: size, background: "var(--accent)", flex: "0 0 auto", fontSize: Math.round(size / 2.6) }}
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
  const [linkState, setLinkState] = useState<"idle" | "busy" | "copied" | "error">("idle");

  // Move focus into the sheet (respecting the email input's autoFocus), trap Tab,
  // close on Escape, and restore focus to the trigger on close.
  const sheetRef = useRef<HTMLDivElement>(null);
  useFocusTrap(sheetRef, { onEscape: onClose });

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

  // Copy link: fetch the claimable short link (server mints the template share
  // + the sharer's referral code) and put it on the clipboard. Anyone who opens
  // it gets their own copy; signups it drives attribute to the sharer.
  async function copyLink() {
    if (linkState === "busy") return;
    setLinkState("busy");
    try {
      const res = await apiFetch("/api/shares/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_type: target.type, item_id: target.id }),
      });
      if (!res.ok) throw new Error("link failed");
      const { url } = await res.json();
      await navigator.clipboard.writeText(url);
      // Metadata only — never the URL itself (it carries the ref code).
      trackEvent("share.link_copied", { itemType: target.type });
      setLinkState("copied");
    } catch {
      setLinkState("error");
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

  const noun = target.type === "link" ? "article" : target.type === "list" ? "list" : "passage";

  return (
    <>
      <div className="scrim" data-testid="share-sheet" data-haptic="hard" onClick={onClose} />
      <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label="Share" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div className="sheet-title">Send this {noun}</div>
          <button type="button" className="icon-btn" data-testid="share-close" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          A copy of “{target.title}” goes to their collection.
        </p>

        {step === "email" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <button
                type="button"
                data-testid="share-copy-link"
                onClick={copyLink}
                disabled={linkState === "busy"}
                className="btn btn-ghost btn-block"
                style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
              >
                <LinkIcon />
                {linkState === "busy" ? "Copying…" : linkState === "copied" ? "Copy link again" : "Copy link"}
              </button>
              {linkState === "copied" && (
                <p data-testid="share-link-copied" style={{ color: "var(--muted)", fontSize: 13, margin: "8px 0 0", textAlign: "center" }}>
                  Link copied — anyone who opens it gets their own copy.
                </p>
              )}
              {linkState === "error" && (
                <p role="alert" style={{ fontSize: 13, color: "var(--danger)", margin: "8px 0 0", textAlign: "center" }}>
                  Couldn&apos;t copy the link — try again.
                </p>
              )}
            </div>
            {recents.length > 0 && (
              <div data-testid="recent-recipients">
                <div className="label" style={{ marginBottom: 8 }}>Recent</div>
                <div style={{ display: "flex", gap: 16, overflowX: "auto", paddingBottom: 4 }}>
                  {recents.map((r) => (
                    <button
                      key={r.email}
                      type="button"
                      data-testid="recent-recipient"
                      title={r.name || r.email}
                      disabled={busy}
                      onClick={() => shareWithKnown(r)}
                      style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flex: "0 0 auto", opacity: busy ? 0.5 : 1 }}
                    >
                      <Avatar name={r.name} email={r.email} src={r.avatarUrl} size={44} />
                      <span style={{ fontSize: 12, color: "var(--ink-soft)", maxWidth: 64, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {firstName(r.name) || r.email}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={lookup} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label htmlFor="share-email" className="label">Or by email</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id="share-email"
                  data-testid="share-email-input"
                  type="email"
                  inputMode="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="field"
                />
                <button type="submit" data-testid="share-continue" disabled={!emailValid || busy} className="btn btn-brass">
                  {busy ? "…" : "Continue"}
                </button>
              </div>
              {error && <p role="alert" style={{ fontSize: 13, color: "var(--danger)" }}>{error}</p>}
            </form>
          </div>
        )}

        {step === "confirm" && recipient && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }} data-testid="share-confirm">
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Avatar name={recipient.name} email={recipient.email} src={recipient.avatarUrl} size={48} />
              {recipient.exists ? (
                <p style={{ color: "var(--ink)" }} data-testid="share-confirm-name">
                  Share with <strong>{recipient.name || recipient.email}</strong>?
                </p>
              ) : (
                <p style={{ color: "var(--ink-soft)", fontSize: 14 }} data-testid="share-pending-msg">
                  <strong>{recipient.email}</strong> hasn&apos;t joined yet. We&apos;ll add this to
                  their collection when they sign in.
                </p>
              )}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                data-testid="share-back"
                onClick={() => {
                  setStep("email");
                  setError(null);
                }}
                className="btn btn-ghost"
              >
                Back
              </button>
              <button type="button" data-testid="share-submit" onClick={submit} disabled={busy} className="btn btn-brass btn-block" style={{ flex: 1 }}>
                {busy ? "Sharing…" : "Share"}
              </button>
            </div>
            {error && <p role="alert" style={{ fontSize: 13, color: "var(--danger)" }}>{error}</p>}
          </div>
        )}

        {step === "done" && recipient && (
          <div style={{ textAlign: "center", padding: "12px 0 4px" }} data-testid="share-done">
            <div className="recip" style={{ background: "var(--accent)", margin: "0 auto 14px", width: 52, height: 52 }}>
              <Check />
            </div>
            <div className="sheet-title">
              {recipient.exists ? `Sent to ${recipient.name || recipient.email}` : `Queued for ${recipient.email}`}
            </div>
            <p style={{ color: "var(--muted)", fontSize: 13.5, marginBottom: 16 }}>
              {recipient.exists
                ? "It's waiting in their inbox."
                : "They'll get it the first time they sign in."}
            </p>
            <button type="button" data-testid="share-done-close" onClick={onClose} className="btn btn-brass btn-block">
              Done
            </button>
          </div>
        )}
      </div>
    </>
  );
}
