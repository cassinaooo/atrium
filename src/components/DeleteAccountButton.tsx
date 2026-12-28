"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { useConfirm } from "@/context/ConfirmProvider";
import { signOutAction } from "@/app/actions/auth-actions";
import { LEGAL_CONTACT_EMAIL } from "@/lib/legal";

// Settings → Account → Delete account. Self-serve account deletion, gated behind
// the shared confirm dialog (irreversible). On success we sign the user out (the
// session JWT still references the now-deleted account, so we must clear it) which
// lands them on the landing page.
export default function DeleteAccountButton() {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    if (busy) return;
    const ok = await confirm({
      title: "Delete account?",
      message:
        "This permanently erases your passages, articles, shares, files and settings. This cannot be undone.",
      confirmLabel: "Delete account",
      cancelLabel: "Cancel",
      danger: true,
    });
    if (!ok) return;

    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/account", { method: "DELETE" });
      if (!res.ok) throw new Error("delete failed");
      // Clear the now-dangling session and return to the front door.
      await signOutAction();
    } catch {
      setError(`Couldn't delete your account. Please try again or email ${LEGAL_CONTACT_EMAIL}.`);
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        data-testid="settings-delete-account"
        className="setting-signout"
        onClick={onDelete}
        disabled={busy}
      >
        {busy ? "Deleting…" : "Delete account"}
      </button>
      {error && (
        <p role="alert" style={{ padding: "0 15px 12px", fontSize: 13, color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </>
  );
}
