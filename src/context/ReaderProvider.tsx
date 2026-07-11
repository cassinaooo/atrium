"use client";

import { withBase } from "@/lib/base-path";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import ReaderOverlay from "@/components/ReaderOverlay";
import type { ReaderSnippet } from "@/lib/reader-props";
import { trackEvent } from "@/lib/telemetry";

// Owns the instant reading OVERLAY. Lives in the root layout (like ShareProvider) so any
// card on any tab can open a passage with ZERO navigation: `openReader(snippet)` renders
// the reader from the snippet the list already holds — no router.push, no RSC round-trip,
// no server render. The URL still becomes `/snippets/[id]` (native history.pushState, which
// Next 16's App Router adopts so usePathname tracks it) so deep-link, share and back behave;
// a cold load of that URL falls to the real route (the server-rendered fallback).
//
// Because the overlay uses NATIVE pushState (not router.push), Next never route-renders the
// passage — home stays in the route slot beneath the overlay. One pathname effect keeps the
// two in sync:
//   • openReader  → pushState `/snippets/[id]` (replaceState if one's already open: one
//                   history entry per reader session, so a single Back exits the reader).
//   • move AWAY   → Back to home, or a forward push to /snippets/[id]/edit → close.
//   • move BACK   → onto a passage URL we still hold (Back from /edit) → REOPEN + refetch,
//                   so the reader returns (fresh, in case the edit changed it) instead of
//                   bare home showing under a stale /snippets/[id] URL.
//   • closeReader → pop our entry so the URL returns to where the reader was opened from.
// On the installed iOS PWA (the primary target) there's no browser chrome, so the in-app ‹
// (→ closeReader) is the only back path; the same effect also covers Android/desktop Back.
interface ReaderContextValue {
  openReader: (snippet: ReaderSnippet) => void;
  closeReader: () => void;
}

const ReaderContext = createContext<ReaderContextValue | null>(null);

// TWO path spellings, one id: the HISTORY URL must carry the /app base path
// (native pushState is not basePath-aware, unlike router.push), while
// usePathname() returns the base-path-STRIPPED pathname — so comparisons
// against `pathname` must use the bare spelling or the effect below closes
// the overlay the moment it opens.
function readerPath(id: string): string {
  return `/snippets/${id}`;
}
function readerUrl(id: string): string {
  return withBase(readerPath(id));
}

interface ActiveReader {
  snippet: ReaderSnippet;
  // Refetch the snippet on mount — set only when REOPENING (Back from /edit), where the
  // retained snapshot may be stale; a fresh open from the list is already current.
  freshen: boolean;
}

export function ReaderProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<ActiveReader | null>(null);
  const pathname = usePathname();
  // Mirror of `active` for the pathname effect (reads current state without re-subscribing)
  // and a flag for whether a poppable history entry sits here to pop on close.
  const activeRef = useRef<ReaderSnippet | null>(null);
  const pushedRef = useRef(false);
  // The last passage shown, retained THROUGH a close so a Back onto its URL reopens it.
  const lastRef = useRef<ReaderSnippet | null>(null);

  const set = useCallback((next: ActiveReader | null) => {
    activeRef.current = next?.snippet ?? null;
    if (next) lastRef.current = next.snippet;
    setActive(next);
  }, []);

  const openReader = useCallback(
    (snippet: ReaderSnippet) => {
      // The reading-funnel "opened" product event (in-app instant overlay path). The
      // cold deep-link/refresh/share path fires source=cold from SnippetReader.
      trackEvent("reader.opened", { source: "overlay" });
      const url = readerUrl(snippet.id);
      if (activeRef.current) {
        // Swap passages without stacking history (reader→reader stays one entry).
        window.history.replaceState({ reader: snippet.id }, "", url);
      } else {
        window.history.pushState({ reader: snippet.id }, "", url);
        pushedRef.current = true;
      }
      set({ snippet, freshen: false });
    },
    [set]
  );

  const closeReader = useCallback(() => {
    if (!activeRef.current) return;
    set(null);
    if (pushedRef.current) {
      pushedRef.current = false;
      // Pop our entry so the URL returns to wherever the reader was opened from.
      window.history.back();
    }
  }, [set]);

  useEffect(() => {
    const cur = activeRef.current;
    if (cur) {
      if (pathname !== readerPath(cur.id)) {
        pushedRef.current = false;
        set(null);
      }
      return;
    }
    const last = lastRef.current;
    if (last && pathname === readerPath(last.id)) {
      pushedRef.current = true; // a real, poppable history entry sits here → Back pops it
      set({ snippet: last, freshen: true });
    }
  }, [pathname, set]);

  return (
    <ReaderContext.Provider value={{ openReader, closeReader }}>
      {children}
      {active && (
        <ReaderOverlay
          key={active.snippet.id}
          snippet={active.snippet}
          freshen={active.freshen}
          onClose={closeReader}
        />
      )}
    </ReaderContext.Provider>
  );
}

export function useReader() {
  const ctx = useContext(ReaderContext);
  if (!ctx) throw new Error("useReader must be used within ReaderProvider");
  return ctx;
}
