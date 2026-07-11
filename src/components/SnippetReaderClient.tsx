"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { SnippetViewSkeleton } from "./skeletons";
import type { ReaderSnippet } from "@/lib/reader-props";
import { trackEvent } from "@/lib/telemetry";

// Client-only mount of the reader for the DEEP-LINK ROUTE. The reading view is derived
// in the browser (renderMarkdownClient uses DOMPurify, which no-ops during SSR), so
// SSR-ing it would hydration-mismatch the reading HTML. ssr:false renders the skeleton
// on the server, then computes the real view on the client — matching the in-app overlay
// (which is already client-only and instant). The home→passage tap NEVER hits this; only
// a cold URL load does, where the brief client render is covered by the skeleton.
const SnippetReader = dynamic(() => import("./SnippetReader"), {
  ssr: false,
  loading: () => <SnippetViewSkeleton />,
});

export default function SnippetReaderClient({ snippet }: { snippet: ReaderSnippet }) {
  // The reading-funnel "opened" event for the COLD path (deep-link / refresh / share
  // open). The in-app overlay path fires source=overlay from ReaderProvider — this
  // wrapper is cold-route-only, so the shared SnippetReader stays untouched (no
  // double-count). Once per mount.
  useEffect(() => {
    trackEvent("reader.opened", { source: "cold" });
  }, []);
  return <SnippetReader snippet={snippet} />;
}
