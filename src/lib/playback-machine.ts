import { setup, assign } from "xstate";

// The reading-view PLAYBACK lifecycle as an explicit state machine, replacing the
// imperative `pendingSeek` resolver + immediate/deferred split in SnippetView. It owns
// "request to play sentence X" and drives the imperative audio engine via INJECTED effects
// (the machine itself touches nothing — it decides WHEN + WITH WHAT PARAMS; the component
// implements HOW). Closes #130 (scrub/pause desync / frozen player): REQUEST is handled
// from EVERY state with `reenter`, so a stuck player is always cleanly recoverable.
//
// PURE + TICK-DRIVEN (no real timers): the component runs the ~120ms poll and sends TICK
// with the live snapshot; the machine tracks the derived timing in context and decides via
// guards — exactly mirroring the old `setInterval` resolver, but as a deterministic reducer
// that unit tests drive by feeding TICK sequences with a controlled `now`. The 65s ceiling,
// wedge-rebuild, buffer-goal lift/reset, durationFinal gate, certainty gate, and capped-seek
// are all preserved (see the inline refs to the resolver behavior they port).

// Resolver constants (ported verbatim from SnippetView's deferred resolver).
export const CEILING_MS = 65_000; // outlast the ~60s align poll ladder, then land on estimate
const RECOVER_STALL_MS = 4_000; // buffered<1 this long → one-shot wedged-source rebuild
const WEDGE_STALL_MS = 8_000; // target unbuffered + no progress this long (cold stream) → timeout
const READY_TRACK_MS = 1_500; // track active this long (no final duration yet) counts as "ready"
const BUF_EPS = 0.3; // treat buffered within 0.3s of the target as "reached"
const BUF_GROW_EPS = 0.5; // buffered must grow by this to count as progress

export interface SeekTarget {
  seg: number;
  sentence: number;
  via: "tap" | "scrub";
  resume: boolean;
}

// The live player/alignment snapshot the component feeds in on REQUEST and each TICK.
export interface PlaybackSnapshot {
  now: number; // performance.now()
  sameClip: boolean; // the target seg is the currently-active clip
  activeSegment: number | null;
  durationFinal: boolean; // the clip's length is trustworthy (not a growing bufferedEnd)
  duration: number; // best duration (final length, else the char estimate) — for target calc
  buffered: number; // furthest buffered second of the active clip
  target: number; // seekTargetSeconds(weights, sentence, duration) — recomputed live
  certain: boolean; // audio-certainty gate: sentence 0 / estimate-mode / real aligned start
}

// Params the machine hands the component's `land` effect when it decides to land a seek.
export interface LandParams {
  seg: number;
  sentence: number;
  target: number;
  seekTo: number; // capped to the buffered region
  capped: boolean; // couldn't buffer to the target → landed short (suppresses postSeekHold)
  estimated: boolean; // landed on the char estimate (duration not final)
  reason: "resolved" | "timeout";
  // The audio needs a fade-in + resume on landing (deferred always paused; an immediate
  // scrub faded for the drag). An immediate TAP keeps playing through the seek → false.
  resume: boolean;
  // Landed straight from REQUEST (no deferred wait) → the component skips the
  // seek.resolved/timeout telemetry (matches the old immediate path) + uses the short fade.
  immediate: boolean;
}

// Injected effects — the component implements these against PlayerProvider + the highlight
// layer. The machine never imports them; they're passed as `input` and stored in context.
export interface PlaybackEffects {
  /** Switch the queue/track to `seg` unless it's already the active clip. */
  switchTrack: (seg: number, sameClip: boolean) => void;
  /** Fade the audio down + pause (the deferred wait). */
  fadeDownPause: () => void;
  /** Lift back-pressure so the buffer can reach a far target. */
  setBufferGoalTo: (seconds: number) => void;
  /** Reset the buffer goal (normal back-pressure) — called on EVERY exit from acquiring. */
  resetBufferGoal: () => void;
  /** One-shot rebuild of a wedged MediaSource (clip never buffers). */
  rebuild: (seg: number, sentence: number) => void;
  /** Do the actual seek + resume + fade-in + postSeekHold + telemetry (component concern). */
  land: (p: LandParams) => void;
}

interface Ctx {
  eng: PlaybackEffects;
  t: SeekTarget | null;
  startedAt: number;
  lastBuf: number;
  lastProgressAt: number;
  trackActiveSince: number | null;
  recovered: boolean;
  last: PlaybackSnapshot | null; // most recent snapshot (for the land params)
}

type Events =
  | { type: "REQUEST"; target: SeekTarget; snapshot: PlaybackSnapshot }
  | { type: "TICK"; snapshot: PlaybackSnapshot }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "CLEAR" };

// ── pure predicates (shared by guards) ──────────────────────────────────────
const reachable = (s: PlaybackSnapshot) => Math.max(0, s.buffered - BUF_EPS);
const isCapped = (s: PlaybackSnapshot) => s.target > reachable(s) && s.buffered > 0;
const targetBuffered = (s: PlaybackSnapshot) => s.buffered + BUF_EPS >= s.target;
const ceilingElapsed = (c: Ctx, s: PlaybackSnapshot) => s.now - c.startedAt > CEILING_MS;

function landParams(
  c: Ctx,
  s: PlaybackSnapshot,
  reason: "resolved" | "timeout",
  opts: { resume: boolean; immediate: boolean }
): LandParams {
  // The IMMEDIATE land is gated on the target already being buffered (canLandImmediate's
  // targetBuffered), so it seeks the EXACT target — the old immediate path never capped.
  // Capping (land just inside the buffered edge) is a DEFERRED/timeout concept for a
  // target that outran the buffer; on a short fully-buffered clip the `buffered - BUF_EPS`
  // backoff would otherwise pull an in-clip target short of its sentence window.
  const capped = !opts.immediate && isCapped(s);
  return {
    seg: c.t!.seg,
    sentence: c.t!.sentence,
    target: s.target,
    seekTo: capped ? reachable(s) : s.target,
    capped,
    estimated: !s.durationFinal,
    reason,
    resume: opts.resume,
    immediate: opts.immediate,
  };
}

export const playbackMachine = setup({
  types: {
    context: {} as Ctx,
    events: {} as Events,
    input: {} as { eng: PlaybackEffects },
  },
  guards: {
    // Same clip, trustworthy length, target already buffered, start certain → land NOW
    // (the resolver's immediate path).
    canLandImmediate: ({ event }) => {
      const s = event.type === "REQUEST" ? event.snapshot : null;
      return !!s && s.sameClip && s.durationFinal && s.certain && targetBuffered(s);
    },
    // One-shot wedged-source rebuild: clip never buffers (stuck <1s for >4s).
    shouldRecover: ({ context, event }) => {
      if (event.type !== "TICK") return false;
      const s = event.snapshot;
      return !context.recovered && s.buffered < 1 && s.now - context.lastProgressAt > RECOVER_STALL_MS;
    },
    waitingForTrack: ({ context, event }) =>
      event.type === "TICK" && event.snapshot.activeSegment !== context.t?.seg,
    // Land "resolved": length usable (final, or track-active long enough), target buffered,
    // AND the start is certain.
    canLand: ({ context, event }) => {
      if (event.type !== "TICK") return false;
      const s = event.snapshot;
      if (s.activeSegment !== context.t?.seg) return false;
      const since = context.trackActiveSince ?? s.now;
      const ready = s.durationFinal || s.now - since > READY_TRACK_MS;
      return ready && targetBuffered(s) && s.certain;
    },
    // Give up → land on the best estimate: stream wedged (unbuffered + no progress) or the
    // ceiling elapsed.
    shouldTimeout: ({ context, event }) => {
      if (event.type !== "TICK") return false;
      const s = event.snapshot;
      if (s.activeSegment !== context.t?.seg) return ceilingElapsed(context, s);
      const wedged = !targetBuffered(s) && s.now - context.lastProgressAt > WEDGE_STALL_MS && !s.durationFinal;
      return wedged || ceilingElapsed(context, s);
    },
  },
  actions: {
    initTarget: assign(({ event }) => {
      if (event.type !== "REQUEST") return {};
      return {
        t: event.target,
        startedAt: event.snapshot.now,
        lastBuf: 0,
        lastProgressAt: event.snapshot.now,
        trackActiveSince: null,
        recovered: false,
        last: event.snapshot,
      };
    }),
    // Track buffer progress + the active-track clock + stash the latest snapshot.
    observe: assign(({ context, event }) => {
      if (event.type !== "TICK") return {};
      const s = event.snapshot;
      const grew = s.buffered > context.lastBuf + BUF_GROW_EPS;
      const trackActive = s.activeSegment === context.t?.seg;
      return {
        last: s,
        lastBuf: grew ? s.buffered : context.lastBuf,
        lastProgressAt: grew ? s.now : context.lastProgressAt,
        trackActiveSince: trackActive ? context.trackActiveSince ?? s.now : context.trackActiveSince,
      };
    }),
    switchTrack: ({ context }) => {
      const s = context.last;
      if (context.t && s) context.eng.switchTrack(context.t.seg, s.sameClip);
    },
    fadeDownPause: ({ context }) => context.eng.fadeDownPause(),
    liftBufferGoal: ({ context, event }) => {
      if (event.type === "TICK") context.eng.setBufferGoalTo(event.snapshot.target + 1);
    },
    resetBufferGoal: ({ context }) => context.eng.resetBufferGoal(),
    recover: assign(({ context, event }) => {
      if (event.type !== "TICK") return {};
      context.eng.rebuild(context.t!.seg, context.t!.sentence);
      return { recovered: true, lastProgressAt: event.snapshot.now };
    }),
    landImmediate: ({ context, event }) => {
      if (event.type !== "REQUEST") return;
      // Immediate: keeps playing through the seek unless it's a scrub (faded for the drag).
      context.eng.land(
        landParams({ ...context, t: event.target } as Ctx, event.snapshot, "resolved", {
          resume: event.target.resume,
          immediate: true,
        })
      );
    },
    landResolved: ({ context, event }) => {
      // Deferred always paused (fadeDownPause) → always resume + fade in.
      if (event.type === "TICK") context.eng.land(landParams(context, event.snapshot, "resolved", { resume: true, immediate: false }));
    },
    landTimeout: ({ context, event }) => {
      if (event.type === "TICK") context.eng.land(landParams(context, event.snapshot, "timeout", { resume: true, immediate: false }));
    },
  },
}).createMachine({
  id: "playback",
  context: ({ input }) => ({
    eng: input.eng,
    t: null,
    startedAt: 0,
    lastBuf: 0,
    lastProgressAt: 0,
    trackActiveSince: null,
    recovered: false,
    last: null,
  }),
  initial: "idle",
  // REQUEST is valid from EVERY state (the #130 recoverability): a new tap/scrub always
  // cleanly re-enters `requesting`, so the player can never wedge unrecoverably.
  on: {
    REQUEST: [
      { guard: "canLandImmediate", target: ".playing", actions: ["initTarget", "landImmediate"], reenter: true },
      { target: ".acquiring", actions: "initTarget", reenter: true },
    ],
    CLEAR: ".idle",
  },
  states: {
    idle: {},
    // The deferred wait: switch track + fade-down-pause on entry, then poll via TICK until
    // we can land (resolved) or give up (timeout). resetBufferGoal on EXIT covers a
    // replaced/cancelled seek (a new REQUEST re-enters) — never leave the goal raised.
    acquiring: {
      entry: ["switchTrack", "fadeDownPause"],
      exit: "resetBufferGoal",
      on: {
        TICK: [
          { guard: "shouldRecover", actions: ["observe", "recover"] },
          { guard: "canLand", target: "playing", actions: ["observe", "landResolved"] },
          { guard: "shouldTimeout", target: "playing", actions: ["observe", "landTimeout"] },
          // still waiting: record progress + lift the buffer goal toward the target.
          { actions: ["observe", "liftBufferGoal"] },
        ],
      },
    },
    playing: {
      on: { PAUSE: "paused" },
    },
    paused: {
      on: { RESUME: "playing" },
    },
  },
});
