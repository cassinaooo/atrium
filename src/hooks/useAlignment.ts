import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent, breadcrumb, captureError } from "@/lib/telemetry";
import { ALIGNER_VERSION, type Alignment, type AlignedSentence } from "@/lib/alignment";
import { DEFAULT_VOICE } from "@/lib/tts-config";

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

// One NDJSON line from the marker stream (/api/snippets/[id]/clip/markers). A `partial`
// carries the cumulative finalized prefix (consumed via `partialAlignment`, so it's shaped
// like an AlignmentReadyRow); `canonical` carries the full object; `timeout` signals the
// server's bounded window elapsed (reopen if still unsettled).
type MarkerStreamEvent =
  | {
      type: "partial";
      seg: number;
      sentences: { i: number; start: number | null; end: number | null }[];
      audio_sec: number;
      aligner_version: number;
    }
  | { type: "canonical"; seg: number; alignment: Alignment }
  | { type: "timeout"; seg: number };

// Build a partial Alignment from a streaming row so the EXISTING alignment-weights path
// consumes it unchanged: its null-start trust boundary uses real times for the finalized
// prefix and the estimate for the rest. Self-contained per row (no client accumulation),
// so a missed stream row can't desync — the next row carries the full picture again.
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
// Delivery is layered (spec §3e). EVERY align request now streams per-sentence rows
// (the batch /align path is incremental too — services/aligner unify), so the same-origin
// MARKER STREAM is the PRIMARY delivery and the poll is demoted to a safety-net floor:
//   1. fetch alignment for every paragraph "of interest" (`segments`) — the active
//      one PLUS a warm-ahead window and the pending-seek target. A HIT 200s the whole
//      object instantly (instant-on-hit); a 204 enqueues the align server-side;
//   2. the marker stream (GET /api/snippets/[id]/clip/markers, NDJSON over fetch) applies
//      the incremental `partial` events in place as sentences finalize (`partialAlignment`)
//      and swaps in the canonical object on the `canonical` event. Same-origin + cookie-
//      authed, so no Supabase JWT / Realtime socket (that path was retired in PR5). Once a
//      seg gets its first partial, its poll backs off (`pollDelayMs`);
//   3. the bounded poll ladder is the FLOOR only: if the stream never delivers (closed /
//      errored / never opened), the seg never flips and the ladder climbs as
//      before — it must outlast a COLD aligner (scale-to-zero cold-start ~20s + compute),
//      so it reaches ~60s. The first hit writes the object, so a re-read is instant.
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
export const RETRY_DELAYS_MS = [2500, 4000, 6000, 9000, 13000, 13000, 13000];

// Now that EVERY alignment request streams per-sentence rows (the batch /align path is
// incremental too — see services/aligner unify), the marker stream is the PRIMARY delivery
// and the poll above is demoted to a safety-net FLOOR: once a seg has received a streaming
// partial, its retries slow to this floor instead of climbing the ladder. Two reasons:
// (1) a healthy stream is already upgrading the paragraph, so fast re-polls are wasted;
// (2) each 204 re-poll re-fires a Cloud Run /align (the read-through enqueues on a miss),
// so rapid retries STACK concurrent aligns for the same seg while one is mid-stream — the
// floor stops that pile-up. The poll stays the reliable floor only: if the stream never
// delivers (closed / errored / never opened), `streaming` never flips and the
// full ladder runs unchanged.
export const ALIGN_POLL_FLOOR_MS = 20000;

// Delay before the next poll attempt, or null when the bounded poll is exhausted. Pure
// so the cadence policy is unit-tested directly (the wiring — a partial flipping
// `streaming` — is exercised by the alignment-on e2e, which is device/preview-only).
export function pollDelayMs(attempt: number, streaming: boolean): number | null {
  if (attempt >= RETRY_DELAYS_MS.length) return null; // bounded either way
  return streaming ? ALIGN_POLL_FLOOR_MS : RETRY_DELAYS_MS[attempt];
}

export function useAlignment({
  snippetId,
  segments,
  streamSegments,
  enabled,
  voice,
}: {
  snippetId: string;
  /** Segments to keep aligned (active + warm-ahead + pending-seek target), deduped.
   *  These get the bounded /align POLL (enqueue on a miss + the ready/exhausted settle). */
  segments: number[];
  /** Segments to also open a live MARKER STREAM for (active + pending-seek ONLY — the
   *  paragraphs the reader is engaged with). The stream delivers progressive partials +
   *  the canonical object fast; warm-ahead segments rely on the poll alone (no held
   *  connection per prefetch). Subset of `segments`. */
  streamSegments: number[];
  enabled: boolean;
  /** The user's TTS voice. Threaded onto the /align + /clip/markers URLs (only when
   *  non-default) so alignment keys off the SAME clip the audio route synthesized —
   *  otherwise a non-default voice would align against the wrong (default) clip. */
  voice?: string;
}): {
  alignments: Record<number, Alignment>;
  // Segments whose CANONICAL alignment object has landed (a 200 from /align). The
  // reading view uses this to "settle" the scrubber: don't paint estimated markers /
  // clip times until the canonical object is in hand (#128, see reading-settle.ts). A
  // streaming partial is NOT enough — it keeps growing, so markers would still creep.
  ready: ReadonlySet<number>;
  // Segments whose bounded poll EXHAUSTED with no canonical object — the settle
  // fallback: reveal the estimate so the UI never hangs in the withheld state (#128).
  exhausted: ReadonlySet<number>;
} {
  const [alignments, setAlignments] = useState<Record<number, Alignment>>({});
  // Mirror of `got` as STATE so the reading view re-renders when a canonical object
  // lands (markers/time reveal); and the set of segments whose poll gave up.
  const [ready, setReady] = useState<Set<number>>(() => new Set());
  const [exhausted, setExhausted] = useState<Set<number>>(() => new Set());
  const got = useRef<Set<number>>(new Set()); // segments we have a 200 for
  // Segments for which the marker stream has delivered ≥1 streaming partial: the stream
  // is the primary delivery for these, so their poll demotes to the slow floor (pollDelayMs).
  const streaming = useRef<Set<number>>(new Set());
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  // Stable across renders; reads the current snippetId via a ref so it never needs
  // to be re-created. The named function expression recurses on itself for the
  // bounded 204 retry without referencing the outer binding.
  const snippetIdRef = useRef(snippetId);
  useEffect(() => {
    snippetIdRef.current = snippetId;
  }, [snippetId]);

  // `&voice=` suffix, non-default only (mirrors snippet-audio.voiceParam) — kept in a
  // ref so the stable fetch callbacks always read the current voice.
  const voiceQueryRef = useRef("");
  voiceQueryRef.current = voice && voice !== DEFAULT_VOICE ? `&voice=${encodeURIComponent(voice)}` : "";

  const requestSeg = useCallback(function run(seg: number, attempt = 0): void {
    if (got.current.has(seg)) return;
    breadcrumb("alignment", "fetch", { seg, attempt });
    const t0 = performance.now();
    void (async () => {
      try {
        const res = await apiFetch(`/api/snippets/${snippetIdRef.current}/align?seg=${seg}${voiceQueryRef.current}`);
        const ms = Math.round(performance.now() - t0);
        if (res.status === 200) {
          const a = (await res.json()) as Alignment;
          got.current.add(seg);
          // Canonical object in hand → mark the segment READY (settles its scrubber)
          // and clear any earlier exhaustion (a late align replaces the fallback).
          setReady((s) => (s.has(seg) ? s : new Set(s).add(seg)));
          setExhausted((s) => (s.has(seg) ? new Set([...s].filter((x) => x !== seg)) : s));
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
          // Once the marker stream is delivering partials for this seg, demote the poll to
          // the floor (the stream is primary; don't keep re-enqueuing /align underneath it).
          const streamingNow = streaming.current.has(seg);
          const delay = pollDelayMs(attempt, streamingNow);
          trackEvent("align.miss", { seg, attempt, ms, will_retry: delay !== null, streaming: streamingNow });
          if (delay !== null) {
            clearTimeout(timers.current.get(seg));
            timers.current.set(seg, setTimeout(() => run(seg, attempt + 1), delay));
          } else {
            // Exhausted the bounded poll — the paragraph stays on the estimate. SETTLE
            // it on the fallback so the scrubber reveals the estimate instead of hanging
            // in the withheld "--:--" / no-markers state forever (#128).
            trackEvent("align.exhausted", { seg, attempts: attempt + 1 });
            setExhausted((s) => (s.has(seg) ? s : new Set(s).add(seg)));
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

  // Live MARKER STREAM (best-effort, primary delivery; replaces the old Supabase Realtime
  // socket). For each engaged segment (active + pending-seek) we open a same-origin
  // streaming fetch to /api/snippets/[id]/clip/markers?seg=N (NDJSON over octet-stream;
  // cookie auth, so no JWT mint / RLS dance — and it works on previews where the sensitive
  // NEXT_PUBLIC_SUPABASE_* aren't inlined). It relays:
  //   { type:"partial", … }   → apply the finalized prefix in place (like a Realtime delta)
  //                             and flip `streaming` so the poll backs off (no pile-up);
  //   { type:"canonical", … } → the final object; apply it + mark ready, stop the stream;
  //   { type:"timeout" }      → the server's bounded window elapsed; reopen (bounded) if we
  //                             still don't hold the canonical.
  // The bounded /align POLL above stays the floor (enqueue on a miss + the exhausted
  // settle); the stream just makes delivery fast + progressive. Aborted on cleanup; a
  // client abort never touches a cache write (the endpoint is pure-read).
  const streamKey = streamSegments.join(",");
  useEffect(() => {
    if (!enabled) return;
    const MAX_REOPENS = 4; // ~4 server windows (~100s) — outlasts a cold align; poll floor backstops
    const controllers = new Set<AbortController>();
    let cancelled = false;

    const openStream = (seg: number, reopen: number): void => {
      if (cancelled || got.current.has(seg)) return;
      const ctrl = new AbortController();
      controllers.add(ctrl);
      trackEvent("align.stream_status", { seg, status: "open", reopen });
      void (async () => {
        try {
          const res = await apiFetch(`/api/snippets/${snippetIdRef.current}/clip/markers?seg=${seg}${voiceQueryRef.current}`, {
            signal: ctrl.signal,
          });
          if (!res.ok || !res.body) return;
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          let timedOut = false;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line) continue;
              let evt: MarkerStreamEvent;
              try {
                evt = JSON.parse(line) as MarkerStreamEvent;
              } catch {
                continue; // ignore a partial/garbage line
              }
              if (evt.type === "partial" && !got.current.has(seg)) {
                streaming.current.add(seg); // stream is delivering → poll backs off
                const partial = partialAlignment(evt);
                if (partial) {
                  trackEvent("align.stream_partial", {
                    seg,
                    finalized: evt.sentences.filter((s) => s.start != null).length,
                    total: evt.sentences.length,
                  });
                  setAlignments((m) => ({ ...m, [seg]: partial }));
                }
              } else if (evt.type === "canonical") {
                got.current.add(seg);
                setReady((s) => (s.has(seg) ? s : new Set(s).add(seg)));
                setExhausted((s) => (s.has(seg) ? new Set([...s].filter((x) => x !== seg)) : s));
                setAlignments((m) => ({ ...m, [seg]: evt.alignment }));
                trackEvent("align.stream_canonical", { seg, n_sentences: evt.alignment.sentences.length });
              } else if (evt.type === "timeout") {
                timedOut = true;
              }
            }
          }
          // Stream closed. If we still don't hold the canonical, reopen (bounded) — the
          // align may still be landing; the poll floor independently backstops.
          if (!cancelled && !got.current.has(seg) && reopen < MAX_REOPENS) {
            trackEvent("align.stream_status", { seg, status: timedOut ? "timeout" : "closed", reopen });
            openStream(seg, reopen + 1);
          }
        } catch (err) {
          if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
          trackEvent("align.stream_status", { seg, status: "error", reopen });
          captureError(err, { context: "alignment.stream", seg });
          // Network blip → one bounded reopen; otherwise lean on the poll floor.
          if (!got.current.has(seg) && reopen < MAX_REOPENS) openStream(seg, reopen + 1);
        } finally {
          controllers.delete(ctrl);
        }
      })();
    };

    for (const seg of streamSegments) {
      if (Number.isInteger(seg) && seg >= 0) openStream(seg, 0);
    }
    return () => {
      cancelled = true;
      for (const c of controllers) c.abort();
    };
    // streamKey captures the engaged set; identity churns each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, streamKey]);

  // Drop pending retry timers on unmount.
  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return { alignments, ready, exhausted };
}
