"use client";

import { useEffect } from "react";
import SnippetReader from "./SnippetReader";
import ReaderHeader from "./ReaderHeader";
import type { ReaderSnippet } from "@/lib/reader-props";

// The reading view rendered as an instant client OVERLAY over the home screen (which
// stays mounted underneath, so backing out is instant too). Owned by ReaderProvider;
// the URL is already `/snippets/[id]` (history.pushState) so deep-link / share / the
// in-app ‹ all behave, but opening did ZERO server work — the snippet came straight
// from the card. Same `.screen`/`.content`/masthead structure as the route so layout,
// sticky bits and safe-areas match exactly.
export default function ReaderOverlay({
  snippet,
  onClose,
  freshen = false,
}: {
  snippet: ReaderSnippet;
  onClose: () => void;
  // Refetch on mount (set when REOPENED via Back, where the snapshot may be stale).
  freshen?: boolean;
}) {
  // Hardware/Esc back as a belt-and-braces close (the in-app ‹ and browser back are
  // handled by ReaderProvider's popstate; this catches a physical keyboard Esc).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="reader-overlay" role="dialog" aria-modal="true" data-testid="reader-overlay">
      <div className="screen">
        <ReaderHeader onBack={onClose} />
        <main className="content">
          <SnippetReader snippet={snippet} onExit={onClose} freshen={freshen} />
        </main>
      </div>
    </div>
  );
}
