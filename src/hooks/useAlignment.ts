import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { createBrowserClient } from "@/lib/supabase";
import { trackEvent, breadcrumb, captureError } from "@/lib/telemetry";
import type { Alignment } from "@/lib/alignment";

// Fetches forced-alignment for the paragraphs being read and keeps it fresh. The
// reading view feeds the result through alignment-weights → the same highlight /
// scrubber / seek consumers, upgrading the estimate to real ~16 ms timestamps. It
// NEVER blocks the UI: a miss just leaves the estimate in place.
//
// Delivery is layered (spec §3e):
//   1. fetch the active paragraph's alignment when it becomes active (200 → use it);
//   2. on a 204 (miss, enqueued server-side), retry a few times — alignment lands a
//      few seconds after synth (~RTF), so a short bounded poll catches the cold path;
//   3. Supabase Realtime refetches the instant alignment_ready lands (best-effort —
//      under the app's non-Supabase auth the browser may receive no rows, so the
//      bounded retries are the reliable fallback, not realtime).

const RETRY_DELAYS_MS = [2500, 4000, 6000, 9000, 13000];

export function useAlignment({
  snippetId,
  activeSegment,
  enabled,
}: {
  snippetId: string;
  activeSegment: number | null;
  enabled: boolean;
}): Record<number, Alignment> {
  const [alignments, setAlignments] = useState<Record<number, Alignment>>({});
  const got = useRef<Set<number>>(new Set()); // segments we have a 200 for
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  // Stable across renders; reads the current snippetId via a ref so it never needs
  // to be re-created. The named function expression recurses on itself for the
  // bounded 204 retry without referencing the outer binding.
  const snippetIdRef = useRef(snippetId);
  useEffect(() => {
    snippetIdRef.current = snippetId;
  }, [snippetId]);

  const requestSeg = useCallback(function run(seg: number, attempt = 0): void {
    if (got.current.has(seg)) return;
    breadcrumb("alignment", "fetch", { seg, attempt });
    const t0 = performance.now();
    void (async () => {
      try {
        const res = await apiFetch(`/api/snippets/${snippetIdRef.current}/align?seg=${seg}`);
        const ms = Math.round(performance.now() - t0);
        if (res.status === 200) {
          const a = (await res.json()) as Alignment;
          got.current.add(seg);
          setAlignments((m) => ({ ...m, [seg]: a }));
          trackEvent("align.hit", {
            seg,
            attempt,
            ms,
            n_sentences: a.sentences.length,
            audio_sec: a.audio_sec,
            quality_ok: a.quality.ok,
            low_conf_from_index: a.quality.low_conf_from_index,
            mean_score: a.quality.mean_score,
          });
        } else if (res.status === 204) {
          const willRetry = attempt < RETRY_DELAYS_MS.length;
          trackEvent("align.miss", { seg, attempt, ms, will_retry: willRetry });
          if (willRetry) {
            clearTimeout(timers.current.get(seg));
            timers.current.set(seg, setTimeout(() => run(seg, attempt + 1), RETRY_DELAYS_MS[attempt]));
          } else {
            // Exhausted the bounded poll — the paragraph stays on the estimate.
            trackEvent("align.exhausted", { seg, attempts: attempt + 1 });
          }
        }
      } catch (err) {
        // Alignment is optional — stay on the estimate, but surface the error.
        captureError(err, { context: "alignment.fetch", seg, attempt });
      }
    })();
  }, []);

  // Fetch the active paragraph's alignment as it becomes active.
  useEffect(() => {
    if (!enabled || activeSegment == null) return;
    requestSeg(activeSegment);
  }, [enabled, activeSegment, requestSeg]);

  // Realtime nudge (best-effort).
  useEffect(() => {
    if (!enabled) return;
    let unsub: (() => void) | undefined;
    try {
      const supabase = createBrowserClient();
      const channel = supabase
        .channel(`alignment:${snippetId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "alignment_ready", filter: `snippet_id=eq.${snippetId}` },
          (payload: { new: { seg?: number } }) => {
            const seg = payload.new?.seg;
            if (typeof seg === "number") {
              trackEvent("align.realtime", { seg });
              got.current.delete(seg);
              requestSeg(seg);
            }
          }
        )
        .subscribe();
      unsub = () => void supabase.removeChannel(channel);
    } catch {
      /* realtime is optional */
    }
    return () => unsub?.();
  }, [enabled, snippetId, requestSeg]);

  // Drop pending retry timers on unmount.
  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return alignments;
}
