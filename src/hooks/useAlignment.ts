import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { createBrowserClient } from "@/lib/supabase";
import { trackEvent, breadcrumb, captureError } from "@/lib/telemetry";
import { ALIGNER_VERSION, type Alignment, type AlignedSentence } from "@/lib/alignment";

// A Phase-2 streaming alignment_ready row: besides the Phase-1 nudge fields it may carry
// a CUMULATIVE per-sentence timing array (real for finalized sentences, null for pending)
// + the audio synthesized so far, so the client upgrades finalized sentences DURING the
// first play without a whole-object refetch. `done=true` means the canonical object is
// written — refetch it (Phase-1 behaviour) for the exact times + words + confidence gate.
interface AlignmentReadyRow {
  seg?: number;
  done?: boolean;
  audio_sec?: number;
  aligner_version?: number;
  sentences?: { i: number; start: number | null; end: number | null }[];
}

// Build a partial Alignment from a streaming row so the EXISTING alignment-weights path
// consumes it unchanged: its null-start trust boundary uses real times for the finalized
// prefix and the estimate for the rest. Self-contained per row (no client accumulation),
// so a missed Realtime row can't desync — the next row carries the full picture again.
// Exported for unit testing the wire-row → Alignment contract.
export function partialAlignment(row: AlignmentReadyRow): Alignment | null {
  if (!row.sentences || !row.sentences.length) return null;
  const sentences: AlignedSentence[] = row.sentences.map((s) => ({
    i: s.i,
    start: s.start,
    end: s.end,
    score: s.start == null ? null : 1,
  }));
  return {
    aligner_version: row.aligner_version ?? ALIGNER_VERSION,
    audio_sec: row.audio_sec ?? 0,
    sentences,
    words: [],
    quality: { ok: true, low_conf_from_index: null, mean_score: 1, span_coverage: 1 },
  };
}

// Fetches forced-alignment for the paragraphs being read and keeps it fresh. The
// reading view feeds the result through alignment-weights → the same highlight /
// scrubber / seek consumers, upgrading the estimate to real ~16 ms timestamps. It
// NEVER blocks the UI: a miss just leaves the estimate in place.
//
// Delivery is layered (spec §3e):
//   1. fetch alignment for every paragraph "of interest" (`segments`) — the active
//      one PLUS a warm-ahead window and the pending-seek target — so the bounded
//      poll is already climbing by the time a cold clip finishes synthesizing;
//   2. on a 204 (miss, enqueued server-side), retry on a bounded ramp — the poll must
//      outlast a COLD aligner: a scale-to-zero Cloud Run revision cold-starts (~20s to
//      load torch + the model) THEN computes (~RTF, e.g. ~17s for a 95s clip), so a
//      first cold read needs the ladder to reach ~60s or the alignment lands JUST after
//      the poll gives up (observed on preview: align.done at 23:00:37 vs exhausted at
//      23:00:34). The first hit also writes the object, so a re-read is instant anyway;
//      the long tail just lets the FIRST read land without a manual retry;
//   3. Supabase Realtime refetches the instant alignment_ready lands (best-effort —
//      under the app's non-Supabase auth the browser may receive no rows, so the
//      bounded retries are the reliable fallback, not realtime).
//
// WHY warm a SET, not just the active segment: batch alignment can only run AFTER a
// clip's audio is fully synthesized + cached (the aligner downloads the finished
// clip), so it always trails first-audio. A cold cross-paragraph TAP already waits
// several seconds while the target clip buffers to the seek point; if we start that
// segment's align poll the instant it's tapped (not when it becomes "active"), the
// alignment often lands DURING that existing wait, and the deferred resolver — which
// reads alignment-derived weights — lands the playhead on real timestamps for free.
// No artificial play-stagger; the buffering wait doubles as the alignment wait.
// (Exact cold middle-of-segment landing still needs Phase 2 streaming alignment.)

// Cumulative ~60s (2.5+4+6+9+13+13+13), so the last refetch fires ~60s after the first
// miss — enough to outlast a cold-start + compute. Early delays stay short (warm/cached
// hits land in 1–2 retries); the tail holds a steady ~13s.
const RETRY_DELAYS_MS = [2500, 4000, 6000, 9000, 13000, 13000, 13000];

export function useAlignment({
  snippetId,
  segments,
  enabled,
}: {
  snippetId: string;
  /** Segments to keep aligned (active + warm-ahead + pending-seek target), deduped. */
  segments: number[];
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

  // Warm alignment for every segment of interest (active + warm-ahead + the tapped
  // pending-seek target). `requestSeg` dedups via `got`, so re-requesting a segment
  // we already have is a no-op; the join key keeps the effect stable across renders
  // that don't change the set.
  const segKey = segments.join(",");
  useEffect(() => {
    if (!enabled) return;
    for (const seg of segments) {
      if (Number.isInteger(seg) && seg >= 0) requestSeg(seg);
    }
    // segKey captures the segment set; `segments` identity churns each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, segKey, requestSeg]);

  // Realtime nudge + STREAMING deltas (best-effort). The app uses NextAuth, so the
  // browser's anon connection can't pass the owner-scoped RLS on alignment_ready —
  // we authorize the Realtime socket with a minted Supabase JWT (carrying google_id)
  // first, so the incremental per-sentence rows actually arrive. If no token (secret
  // absent / not bootstrapped), we still subscribe but it stays inert — the bounded
  // poll above remains the reliable delivery floor.
  useEffect(() => {
    if (!enabled) return;
    let unsub: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createBrowserClient();
        // Authorize the socket + REPORT the outcome, so a silent realtime-auth failure
        // (no token / mint disabled / bad secret) is visible instead of degrading
        // invisibly to the poll. `authed` distinguishes "we set a user token" from
        // "anon connection" (which can't pass the owner RLS).
        let authed = false;
        try {
          const res = await apiFetch("/api/realtime/token");
          if (res.status === 200) {
            const { token } = (await res.json()) as { token?: string };
            if (token) {
              await supabase.realtime.setAuth(token);
              authed = true;
              trackEvent("align.realtime_token", { ok: true, status: 200 });
            } else {
              trackEvent("align.realtime_token", { ok: false, status: 200, reason: "empty" });
            }
          } else {
            // 204 = no JWT secret configured (realtime stays poll-only by design).
            trackEvent("align.realtime_token", { ok: false, status: res.status, reason: "no_token" });
          }
        } catch (err) {
          trackEvent("align.realtime_token", { ok: false, reason: "fetch_failed" });
          captureError(err, { context: "realtime.token" });
        }
        if (cancelled) return;
        const channel = supabase
          .channel(`alignment:${snippetId}`)
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "alignment_ready", filter: `snippet_id=eq.${snippetId}` },
            (payload: { new: AlignmentReadyRow }) => {
              const row = payload.new;
              const seg = row?.seg;
              if (typeof seg !== "number") return;
              // Incremental streaming upgrade: apply the finalized sentences in place, no
              // refetch — but stop once we already hold the canonical object (got), so a
              // late partial can't clobber the exact times.
              if (row.done === false && row.sentences && !got.current.has(seg)) {
                const partial = partialAlignment(row);
                if (partial) {
                  trackEvent("align.stream_partial", {
                    seg,
                    finalized: row.sentences.filter((s) => s.start != null).length,
                    total: row.sentences.length,
                  });
                  setAlignments((m) => ({ ...m, [seg]: partial }));
                }
                return;
              }
              // Done / plain nudge → refetch the canonical object (Phase-1 path).
              trackEvent("align.realtime", { seg });
              got.current.delete(seg);
              requestSeg(seg);
            }
          )
          // The subscribe STATUS is the smoking gun for realtime auth: SUBSCRIBED =
          // the channel (and its RLS) accepted our token and rows will flow;
          // CHANNEL_ERROR/TIMED_OUT = the token was rejected (wrong secret / wrong
          // claims / legacy-HS256 not honored) — the previous code swallowed this, so
          // realtime failed invisibly and we fell back to the poll with no signal.
          .subscribe((status, err) => {
            breadcrumb("alignment", "realtime_status", { status, authed });
            if (status === "SUBSCRIBED") {
              trackEvent("align.realtime_status", { status, authed, ok: true });
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              trackEvent("align.realtime_status", {
                status,
                authed,
                ok: false,
                error: err?.message ?? null,
              });
            }
          });
        unsub = () => void supabase.removeChannel(channel);
      } catch (err) {
        trackEvent("align.realtime_status", { status: "EXCEPTION", ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [enabled, snippetId, requestSeg]);

  // Drop pending retry timers on unmount.
  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return alignments;
}
