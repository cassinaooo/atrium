"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { promoNoticeCopy } from "@/lib/promo-notice-copy";
import type { PromoRejectReason } from "@/lib/attribution";

// One-time notice shown after a signup whose promo code didn't apply
// (dead/expired/capped). Mounted in the tabs layout: on first load it asks
// GET /api/promo-notice; if there's a pending notice it shows a single-OK modal
// once (localStorage-gated per code) and emits promo.notice_shown. Passive —
// any failure is silent (no notice is never an error). Server logs the matching
// attribution.promo_rejected at signup time.
export default function PromoNotice() {
  const [notice, setNotice] = useState<{ code: string; reason: PromoRejectReason } | null>(null);
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    (async () => {
      try {
        const res = await apiFetch("/api/promo-notice");
        if (!res.ok) return;
        const { notice: n } = (await res.json()) as {
          notice: { code: string; reason: PromoRejectReason } | null;
        };
        if (!n) return;
        const key = `promo.notice.seen.${n.code}`;
        if (localStorage.getItem(key) === "1") return;
        localStorage.setItem(key, "1");
        trackEvent("promo.notice_shown", { code: n.code, reason: n.reason });
        setNotice(n);
      } catch {
        /* passive read — never surface an error here */
      }
    })();
  }, []);

  if (!notice) return null;
  const { title, message } = promoNoticeCopy(notice.code, notice.reason);

  return (
    <>
      <div className="scrim" data-haptic="hard" onClick={() => setNotice(null)} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="promo-notice-title"
        data-testid="promo-notice"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="promo-notice-title" data-testid="promo-notice-title" className="sheet-title">
          {title}
        </h2>
        <p data-testid="promo-notice-message" style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
          {message}
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button type="button" data-testid="promo-notice-ok" onClick={() => setNotice(null)} className="btn btn-brass">
            Got it
          </button>
        </div>
      </div>
    </>
  );
}
