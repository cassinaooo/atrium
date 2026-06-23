"use client";

import dynamic from "next/dynamic";
import { SnippetViewSkeleton } from "./skeletons";
import type { ReaderSnippet } from "@/lib/reader-props";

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
  return <SnippetReader snippet={snippet} />;
}
