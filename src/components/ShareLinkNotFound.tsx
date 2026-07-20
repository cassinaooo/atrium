"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { trackEvent } from "@/lib/telemetry";

// Terminal state of an /i/<short> deep link that can't open for this account
// (not the recipient / unknown / already dismissed). One dialog, one button —
// deliberately the same copy for every reason so a link can't be probed to
// learn whether a share exists. Mirrors ConfirmDialog's scrim/dialog anatomy.
export default function ShareLinkNotFound({ reason }: { reason: string }) {
  const router = useRouter();

  useEffect(() => {
    trackEvent("share.link_denied", { reason });
  }, [reason]);

  const goHome = () => router.replace("/");

  return (
    <>
      <div className="scrim" data-testid="share-link-not-found-backdrop" onClick={goHome} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="share-link-not-found-title"
        data-testid="share-link-not-found"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="share-link-not-found-title" className="sheet-title">
          Passage not found
        </h2>
        <p style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
          This link doesn&apos;t match a passage shared with this account.
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn btn-brass"
            data-testid="share-link-not-found-ok"
            onClick={goHome}
          >
            OK
          </button>
        </div>
      </div>
    </>
  );
}
