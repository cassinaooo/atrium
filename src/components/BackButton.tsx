"use client";

import { useRouter } from "next/navigation";
import { Back } from "./atrium-icons";

// Top-bar back affordance for detail screens (the reading view, editor,
// settings) — the in-app ‹ is the ONLY back affordance in an installed iOS PWA
// (no browser chrome). Goes back in history when there is any, else falls to the
// Collection home. A real ≥44px tap target reads better to VoiceOver than a
// non-interactive title.
export default function BackButton({ fallbackHref = "/" }: { fallbackHref?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      data-testid="back-button"
      aria-label="Go back"
      onClick={() => {
        if (typeof window !== "undefined" && window.history.length > 1) router.back();
        else router.push(fallbackHref);
      }}
      className="icon-btn"
      style={{ marginLeft: -8 }}
    >
      <Back />
    </button>
  );
}
