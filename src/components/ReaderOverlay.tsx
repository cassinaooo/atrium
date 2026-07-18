"use client";

import { useEffect, useRef } from "react";
import SnippetReader from "./SnippetReader";
import ReaderHeader from "./ReaderHeader";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import type { ReaderSnippet } from "@/lib/reader-props";

// The reading view rendered as an instant client OVERLAY over the home screen (which
// stays mounted underneath, so backing out is instant too). Owned by ReaderProvider;
// the URL is already `/passages/[id]` (history.pushState) so deep-link / share / the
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

  // The passage opens as a pushState overlay (no navigation), so nothing would
  // otherwise be announced. The spoken handoff is two SHORT utterances: focus
  // lands straight on the Listen button ("Listen, button" — one Enter from
  // narration) and a concise live region confirms WHICH passage ("Reading
  // {title}" — Orca doesn't reliably announce the dialog's own name on a
  // programmatic focus move). Focusing the container instead made Orca read its
  // entire contents — the run-on in docs/screen-reader-experience.md gap 1.
  // Tab stays trapped inside; focus returns to the card on close.
  const overlayRef = useRef<HTMLDivElement>(null);
  useFocusTrap(overlayRef, {
    initialFocusSelector: '[data-testid="snippet-play"]',
  });
  const title = snippet.title || "Untitled passage";

  return (
    // NOT focusable (no tabIndex): a focusable container is where Chromium
    // parks DOM focus during every focus transition between the paragraph
    // shadows — the round-9 probe showed focusout(shadow A) → focusin(THIS
    // dialog) → focusin(shadow B) on every TalkBack swipe, bouncing the SR's
    // reading context through a text-rich node (and re-announcing text
    // formatting at each arrival). With no focusable ancestor the transition
    // falls through body (no focusin, no announcement). The trap's on-open
    // focus lands on the Listen button, which never needed the container.
    <div
      ref={overlayRef}
      className="reader-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Passage: ${title}`}
      data-testid="reader-overlay"
    >
      {/* The one concise announcement of the open — dialog contents are never
          auto-read now that focus lands on the play button, so this can't run
          on. IDENTICAL text to the dialog's aria-label: TalkBack announces the
          label at focus-enter, Orca needs the live region (it doesn't reliably
          announce a dialog's name on a programmatic focus move) — same words
          either way, never two different utterances. */}
      <p role="status" aria-live="polite" className="sr-only">
        Passage: {title}
      </p>
      <div className="screen">
        <ReaderHeader onBack={onClose} />
        <main className="content">
          <SnippetReader snippet={snippet} onExit={onClose} freshen={freshen} />
        </main>
      </div>
    </div>
  );
}
