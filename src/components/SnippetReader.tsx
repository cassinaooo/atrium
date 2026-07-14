"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import SnippetView from "./SnippetView";
import { readerPropsFromSnippet, type ReaderSnippet } from "@/lib/reader-props";
import { apiFetch } from "@/lib/api-fetch";
import { startReadingSession, endReadingSession } from "@/lib/reading-session";

// Bridges a snippet the client already holds (the home card hands its full row to the
// overlay; the deep-link route server-fetches it once) to SnippetView, computing the
// rendered HTML + per-paragraph segments IN THE BROWSER (readerPropsFromSnippet) — the
// work that used to block on a server round-trip. Used by BOTH the instant overlay and
// the cold-load route, so they render identically.
//
// SnippetView used to rely on `router.refresh()` to re-pull the snippet after a
// refine/revert; here we own the snippet in state and refetch it instead, so the same
// component works whether it's mounted in an overlay (no route to refresh) or a route.
export default function SnippetReader({
  snippet: initial,
  onExit,
  freshen = false,
}: {
  snippet: ReaderSnippet;
  // Where "back out of this passage" goes: the overlay closes itself; on the route it's
  // omitted, so SnippetView falls back to navigating home (router.push("/")).
  onExit?: () => void;
  // Refetch on mount: the overlay sets this only when REOPENED (Back from /edit), where the
  // retained snapshot may be stale. A fresh open from the list is already current → skip.
  freshen?: boolean;
}) {
  const [snippet, setSnippet] = useState<ReaderSnippet>(initial);

  // Listening-engagement session (listened-minutes vs page-minutes + the
  // sample.listened funnel step) — one per mounted passage, both surfaces.
  // PlayerProvider feeds it the audio ground truth; see reading-session.ts.
  const origin = snippet.origin;
  useEffect(() => {
    startReadingSession({ snippetId: initial.id, sample: origin === "sample" });
    return () => endReadingSession(initial.id);
  }, [initial.id, origin]);

  const { renderedHtml, audioVersion, segments } = useMemo(
    () => readerPropsFromSnippet(snippet),
    [snippet]
  );

  // Replaces SnippetView's `router.refresh()`: re-pull the canonical row (after a
  // refine accept / revert) and re-derive the view from it. Resolves only once state
  // is updated so the refine "applying → idle" handover (which waits on the new
  // refined_markdown) fires.
  const refreshContent = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/snippets/${snippet.id}`);
      if (!res.ok) return;
      const { snippet: fresh } = await res.json();
      if (fresh) setSnippet((prev) => ({ ...prev, ...fresh }));
    } catch {
      /* leave the current view; the refine path captures its own errors */
    }
  }, [snippet.id]);

  // Reopened via Back (e.g. from the editor) — pull the canonical row once so a just-saved
  // edit shows fresh, not the retained pre-edit snapshot. The common instant open skips this.
  // Deferred to a microtask so the refetch+setState never runs synchronously in the effect.
  useEffect(() => {
    if (freshen) queueMicrotask(() => void refreshContent());
    // Mount-only: `freshen` is fixed per overlay instance (keyed by snippet id).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SnippetView
      snippet={snippet}
      renderedHtml={renderedHtml}
      audioVersion={audioVersion}
      segments={segments}
      onExit={onExit}
      onContentRefresh={refreshContent}
    />
  );
}
