"use client";

import { useRouter } from "next/navigation";
import { Back } from "./atrium-icons";
import MastheadTitle from "./MastheadTitle";

// The reading view's masthead — the SAME chrome whether the passage was opened as an
// instant in-app overlay (ReaderProvider, `onBack` = close it) or reached cold via the
// deep-link route (no `onBack` → the in-app ‹ walks history, the only back affordance in
// an installed iOS PWA). Mirrors AppHeader's detail-screen shape (back + "Passage"); the
// account avatar was removed app-wide (Sign off lives in Settings now).
export default function ReaderHeader({ onBack }: { onBack?: () => void }) {
  const router = useRouter();

  const back =
    onBack ??
    (() => {
      if (typeof window !== "undefined" && window.history.length > 1) router.back();
      else router.push("/");
    });

  return (
    <header className="masthead">
      <div className="masthead-left">
        <button
          type="button"
          data-testid="back-button"
          aria-label="Go back"
          onClick={back}
          className="icon-btn"
          style={{ marginLeft: -8 }}
        >
          <Back />
        </button>
        <MastheadTitle section="Passage" brand={false} />
      </div>
    </header>
  );
}
