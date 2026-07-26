import { useEffect, useRef, type RefObject } from "react";
import { activeSentence } from "@/lib/sentence-split";
import { easeStep, effectiveDuration, readingScrollAnchor, FOLLOW_TAU_MS } from "@/lib/smooth-follow";

// Drives spoken-SENTENCE highlighting + a NUDGE-TO-TOP follow scroll over the
// paragraph blocks rendered by SnippetView. The sentence <span data-sentence=k>
// markup is baked into the HTML React renders (see wrap-sentences); this hook
// only reads the per-segment weights and toggles highlight/scroll imperatively.
//
// The audio engine only gives PER-PARAGRAPH time (no word timestamps), so the
// active sentence is ESTIMATED: each paragraph's playback progress maps onto its
// length-weighted sentences (a rAF loop extrapolates between the ~4Hz timeupdates).
//
// SCROLL MODEL: when the highlighted sentence CHANGES, gently nudge it to the TOP
// of the reading area (just below the sticky bar) ONCE, then STOP — we do NOT
// continuously re-anchor it (the old "keep it at 25%" fought the user and
// flickered). ANY user pointer/scroll/key action interrupts and hands control
// back; we re-engage only after USER_IDLE_MS of quiet. Every nudge starts from
// where the view CURRENTLY is, so engaging never jumps.

// Nudge easing time constant (ms) — the follow-scroll's snappiness. Lives in
// smooth-follow.ts (FOLLOW_TAU_MS) so it's exported + unit-tested; smaller = snappier.
const TAU_MS = FOLLOW_TAU_MS;
// After any user pointer/scroll/key action, leave the scroll alone for this long
// before re-engaging the auto-nudge (so a tap/scroll isn't immediately undone).
const USER_IDLE_MS = 2000;
// Grace after an EXTERNAL programmatic scroll (TalkBack scrolling a swiped-to
// paragraph into view): longer than a touch's — the SR rhythm is announce
// (~1.5s), decide, double-tap — and the follow-scroll must not steal the
// target back out of view in between.
const EXTERNAL_SCROLL_IDLE_MS = 5000;
// Fast easing while the scrubber is being dragged — the preview should track the
// finger almost immediately (the user asked for ~100ms).
const SEEK_TAU_MS = 100;
// Cap how far we extrapolate time past the last `timeupdate` (~4Hz) so a streaming
// stall can't race the sentence estimate to the paragraph end and snap back.
const MAX_EXTRAPOLATION_S = 1;
// A scroll event this soon after one of OUR writes is our own in-flight animation, not
// an external scroll — comfortably longer than a frame so a fast nudge (writing every
// ~16ms) is never misread as external. (Well under a human's re-scroll reaction time.)
const OWN_SCROLL_SETTLE_MS = 120;

// Whether the rAF loop still has animation work and should schedule another frame.
// It keeps running while PLAYING (the highlight advances + the view follows), while
// DRAGGING the scrubber (fast-follow), while a nudge is still EASING, and through the
// transient PENDING-TRANSITION states — an `override` pinned by a tap/resume (it must
// glide/hold, and its clearing hands back to the follow) or a STAGED passage (suppress,
// about to play). It STOPS only in the steady state: a docked passage PAUSED with the
// highlight settled and nothing pending — the common "reading silently" case, which is
// the battery win (previously it burned 60fps repainting a stationary highlight). A
// commit (any state change) re-wakes it. Pure so the stop/keep policy is unit-tested.
export function shouldContinueSpokenLoop({
  playing,
  seeking,
  nudging,
  override,
  suppress,
  userIdlePending,
}: {
  playing: boolean;
  seeking: boolean;
  nudging: boolean;
  override: boolean;
  suppress: boolean;
  // A user gesture (incl. the Play tap itself) suspends the follow-scroll for
  // USER_IDLE_MS; a nudge owed to the current sentence must still fire when that
  // window LAPSES. Keep the loop alive across it — otherwise a short/fast clip that
  // ENDS mid-suspension leaves the pending nudge stranded (seg never scrolls up).
  userIdlePending: boolean;
}): boolean {
  return playing || seeking || nudging || override || suppress || userIdlePending;
}

interface Options {
  bodyRef: RefObject<HTMLElement | null>;
  activeSegment: number | null; // playing paragraph index, or null when not this snippet
  // The per-clip playhead, read EACH FRAME from the out-of-React PlayerClock store
  // (player-clock.ts) — NOT a React prop. This is what keeps a ~4–8Hz time report from
  // re-rendering the reading view; the rAF re-bases its extrapolation whenever the
  // returned value changes. Unit tests pass a simple closure.
  clockSource: () => number;
  duration: number; // per-track duration (s); 0/NaN until known
  // Whether `duration` is FINAL (server header / known boundary / endOfStream) vs a
  // provisional live `bufferedEnd` that still GROWS as a cold clip streams in. When
  // false we must NOT divide currentTime by it — the growing denominator makes the
  // estimated sentence slide BACKWARD (the paragraph-75 "highlight walks back" bug);
  // use the stable char estimate instead until the real length lands.
  durationFinal: boolean;
  isPlaying: boolean;
  weights: number[][]; // per-segment sentence weights (index === segment index)
  // When set, PIN the highlight to this exact sentence and glide it into view,
  // ignoring the time estimate. Used while a tapped sentence we don't yet have
  // audio for is being synthesized/sought — the highlight moves AT ONCE, then
  // playback resumes there once it's ready and the override is cleared.
  override?: { segment: number; index: number } | null;
  // True while the user is actively DRAGGING the scrubber. The override is the
  // previewed sentence; we fast-follow it (≈SEEK_TAU_MS) and IGNORE the user-idle
  // suspension — the drag's own touchmoves would otherwise freeze the scroll, but a
  // scrubber drag is a navigation gesture, not a content scroll, so it should track.
  seeking?: boolean;
  // While true, paint the highlight in place but DON'T auto-scroll. Set while a
  // passage is STAGED paused at its resume point, so opening it never yanks the
  // view on first render; cleared the moment playback starts. The scrubber-drag
  // (`seeking`) fast-follow still wins — it's checked first.
  suppressScroll?: boolean;
  // Set of "<segment>:<index>" keys currently REFINING (requested render+alignment,
  // not yet certain). We toggle `data-refining` on those spans every frame — in the
  // SAME self-heal pass as the highlight, so a React re-render that rewrites the
  // paragraph HTML can't strip it. Independent of the active/scroll position.
  refining?: Set<string>;
  // Fired when the HIGHLIGHTED sentence changes, with whether it came from an
  // `override` (a user tap/drag/hold) or the time `estimate`. Lets the caller log
  // the highlight track (so a "previous sentence lit up after a tap" is visible in
  // the logs, distinct from what the user clicked). Change-gated already.
  onHighlight?: (h: {
    segment: number;
    index: number;
    source: "override" | "estimate";
    // The scroll the highlight change drives: target = anchored scrollTop, from =
    // current scrollTop, mode = seek (holding the scrubber) | follow | idle (user
    // scrolling). Omitted when the sentence element isn't measurable.
    scrollTarget?: number;
    scrollFrom?: number;
    mode?: "seek" | "follow" | "idle";
  }) => void;
  // Optional TRANSIENT source of per-segment display weights, read EACH FRAME straight
  // from the MarkerStore (no React render) — so the highlight reflects a marker upgrade
  // on the very next tick rather than the next reconciliation. Returns undefined for a
  // segment the store hasn't seen yet; we then fall back to the `weights` prop. Omitted by
  // the unit tests + estimate-mode callers, leaving the prop path byte-for-byte unchanged.
  markerSource?: { weightsAt: (seg: number) => number[] | undefined };
  // Subscribe to PLAYHEAD changes (the out-of-React clock store). The loop self-stops
  // when idle and is re-woken by React commits; but the playhead no longer lives in
  // React (battery pass), so a seek/scrub that moves the clock WHILE PAUSED produces no
  // commit and the highlight/scroll would go stale. Waking on a clock change closes that
  // gap: during playback the loop is already running so the wake is a no-op, and a
  // paused-idle passage gets no ticks (so it stays stopped — the battery win holds). Only
  // a genuine playhead move (a paused seek) wakes it for one settling pass. Omitted by
  // unit tests / estimate callers with no store.
  clockSubscribe?: (cb: () => void) => () => void;
}

type Scroller = {
  get(): number;
  set(v: number): void;
  viewport(): number;
  topOf(el: Element): number;
  // Height of the sticky top bar overlapping the scroll area — the spoken line
  // must stay BELOW it to be visible.
  topInset(): number;
  // The last position WE wrote (null before the first write) — lets the scroll
  // listener tell our own writes from an EXTERNAL scroll (TalkBack show-on-screen).
  lastWrite(): number | null;
  // When (perf clock) we last wrote — so the scroll listener can recognise our OWN
  // in-flight animation by recency, not only by position (a fast nudge jumps >24px
  // per frame and the async scroll event lags our latest write, so the position
  // check alone misreads it as an external scroll).
  lastWriteAt(): number;
};

export function useSpokenScroll({
  bodyRef,
  activeSegment,
  clockSource,
  duration,
  durationFinal,
  isPlaying,
  weights,
  override,
  seeking,
  suppressScroll,
  refining,
  onHighlight,
  markerSource,
  clockSubscribe,
}: Options): void {
  // Live state mirrored into a ref so the rAF loop reads fresh values without
  // re-subscribing every render. (Mirrored in an effect, not during render.)
  const live = useRef({ activeSegment, duration, durationFinal, isPlaying, weights, override, seeking, suppressScroll, refining, onHighlight, markerSource, clockSource, clockSubscribe });
  useEffect(() => {
    live.current = { activeSegment, duration, durationFinal, isPlaying, weights, override, seeking, suppressScroll, refining, onHighlight, markerSource, clockSource, clockSubscribe };
  });

  // Last known playhead + when we learned it, for extrapolation. Re-based inside the
  // loop whenever clockSource() returns a new value (the store ticks ~4–8Hz); between
  // ticks the loop extrapolates from `at`. (Previously mirrored from a React prop via
  // an effect; the store read removes the per-tick re-render.)
  const clock = useRef({ time: 0, at: 0, seen: NaN });

  // The last highlight the rAF applied ({segment,index}) — so a change-driven effect
  // can RE-APPLY it (self-heal) after a React re-render rewrites the paragraph HTML,
  // WITHOUT the rAF having to repaint every frame. null when nothing is highlighted.
  const appliedRef = useRef<{ segment: number; index: number } | null>(null);

  // The loop's own `start()` (set while the loop effect is mounted). The rAF SELF-STOPS
  // when there's nothing to animate (paused + settled, not seeking, no nudge in flight);
  // a commit calls this to give it a chance to run again. This is the battery win: a
  // docked-but-paused passage no longer burns a 60fps loop.
  const wakeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    wakeRef.current?.();
  });

  // Run the loop while playing this snippet OR while an override is pinned (so a
  // tapped sentence highlights immediately even before its track is current).
  const following = activeSegment != null || override != null;

  // SELF-HEAL (change-driven, not per-frame): re-apply the current highlight + the
  // refining set on every commit. A React re-render that rewrites a paragraph's
  // dangerouslySetInnerHTML drops our classes; this restores them on the SAME commit.
  // Doing it here — instead of inside the rAF every frame — is what lets the rAF stop
  // when idle (paused/settled) without the highlight decaying. No deps: runs each
  // commit, but SnippetView now re-renders only on real state changes (not per tick).
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (!following) return; // the following-effect below clears everything on unfollow
    if (appliedRef.current) applyHighlight(body, appliedRef.current.segment, appliedRef.current.index);
    applyRefining(body, refining ?? null);
  });

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (!following) {
      applyHighlight(body, null, 0);
      applyRefining(body, null);
      appliedRef.current = null;
      return;
    }

    const reduced =
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let running = false;
    let lastFrame = 0;
    let eased: number | null = null;
    let nudgedKey: string | null = null; // sentence already snapped to top → stop
    let nudgingKey: string | null = null; // sentence currently being eased toward top
    let scroller: Scroller | null = null;
    let userAt = -Infinity;
    let lastHlKey: string | null = null; // last highlight reported to onHighlight (dedupe)
    let lastAppliedKey: string | null = null; // last key written to the DOM (dedupe applyHighlight)

    // Start the rAF if it isn't already running. Idempotent — called by the wake
    // effect on every commit, so any state change gives the loop a chance to run and
    // re-settle (then it self-stops again when idle).
    const start = () => {
      if (running) return;
      running = true;
      lastFrame = 0;
      raf = requestAnimationFrame(loop);
    };
    wakeRef.current = start;

    // Wake the loop whenever the PLAYHEAD moves (out-of-React clock store). While
    // playing the loop is already running so this is a no-op; while paused the clock
    // only ticks on a real seek/scrub, which must re-settle the highlight + follow even
    // though it produced no React commit. Paused-idle gets no ticks, so the loop stays
    // stopped (battery win preserved).
    const unsubClock = live.current.clockSubscribe?.(() => start()) ?? null;

    // ANY user pointer/scroll/key action releases auto-scroll (and cancels an
    // in-flight nudge); we re-engage only after USER_IDLE_MS of quiet. Our own
    // programmatic scrolling fires "scroll", which we don't act on — no false
    // positives. (pointermove/mousemove are deliberately NOT listened to, or a
    // desktop hover would suspend scrolling.)
    const onUserAction = () => {
      userAt = now();
      nudgingKey = null;
    };
    const events = ["wheel", "touchstart", "touchmove", "pointerdown", "keydown"];
    for (const ev of events) window.addEventListener(ev, onUserAction, { passive: true });
    // EXTERNAL programmatic scrolls must ALSO yield (device round 10): TalkBack's
    // show-on-screen — scrolling a swiped-to paragraph into view — arrives with NO
    // touch/pointer events, so the follow-scroll used to override it on the next
    // frame and bounce the user's target back out of view (their double-tap then
    // landed on the wrong paragraph). Distinguish ours from external by position:
    // the scroller records every value WE write; a scroll event whose position is
    // away from our last write wasn't ours → treat like a user action, with a
    // longer grace (the SR rhythm is announce ~1.5s, then decide, then double-tap).
    const onScroll = () => {
      const s = scroller;
      if (!s) return;
      const w = s.lastWrite();
      // Our own write — by settled position OR by recency. A nudge writes every frame,
      // so any scroll event fired DURING our animation is within a couple of frames of a
      // write; only when we've been quiet (no recent write) is a scroll genuinely external
      // (TalkBack show-on-screen). The recency guard is what stops a fast tap-jump's own
      // easing from being misread as external and freezing the scroll mid-screen.
      if (w != null && Math.abs(s.get() - w) <= 24) return;
      if (now() - s.lastWriteAt() < OWN_SCROLL_SETTLE_MS) return;
      userAt = now() + (EXTERNAL_SCROLL_IDLE_MS - USER_IDLE_MS); // extend the quiet window
      nudgingKey = null;
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });

    const loop = (t: number) => {
      const { activeSegment: seg, duration: rawDur, durationFinal: durFinal, isPlaying: playing, weights: w, override: ov, seeking: seekingNow, suppressScroll: suppress, onHighlight, markerSource: mk, clockSource: readClock } = live.current;
      scroller ??= makeScroller(body);

      // Re-base the extrapolation clock when the store's playhead moved since last frame
      // (the store ticks ~4–8Hz); between ticks the loop extrapolates from `at`.
      const liveT = readClock();
      if (liveT !== clock.current.seen) clock.current = { time: liveT, at: t, seen: liveT };

      // Schedule the next frame ONLY while something is animating (see
      // shouldContinueSpokenLoop) — otherwise stop, and let a commit re-wake us. Reads
      // the LIVE `nudgingKey`, so it's defined per-iteration after the branches set it.
      const sched = () => {
        lastFrame = t;
        if (shouldContinueSpokenLoop({ playing, seeking: !!seekingNow, nudging: nudgingKey != null, override: ov != null, suppress: !!suppress, userIdlePending: now() - userAt < USER_IDLE_MS })) {
          raf = requestAnimationFrame(loop);
        } else {
          running = false;
          raf = 0;
        }
      };

      // Which sentence is highlighted right now: a tap/drag override pins it,
      // otherwise estimate it from per-paragraph playback progress.
      let aseg: number;
      let index: number;
      const source: "override" | "estimate" = ov ? "override" : "estimate";
      if (ov) {
        aseg = ov.segment;
        index = ov.index;
      } else if (seg != null) {
        // Best display weights for the playing paragraph: the transient store read when
        // wired (reflects a marker upgrade next frame), else the `weights` prop. Same
        // values in estimate mode (store weights === baseWeights === the prop).
        const sw = mk?.weightsAt(seg) ?? w[seg] ?? [];
        // Use the live per-clip duration ONLY when it's final; while a cold clip
        // streams (durationFinal false, rawDur = a growing bufferedEnd), fall back
        // to the stable char estimate so the highlight advances monotonically
        // instead of walking backward as the denominator grows.
        const dur = effectiveDuration(durFinal ? rawDur : NaN, sw);
        const elapsed = playing && clock.current.at ? (t - clock.current.at) / 1000 : 0;
        const estT = clock.current.time + Math.min(Math.max(0, elapsed), MAX_EXTRAPOLATION_S);
        const progress = dur > 0 ? Math.min(1, Math.max(0, estT / dur)) : 0;
        index = activeSentence(sw, progress).index;
        aseg = seg;
      } else {
        return sched();
      }

      // Apply the highlight only when it CHANGES — the self-heal effect covers React
      // re-renders (it re-applies appliedRef), so the rAF needn't repaint every frame.
      // Record it for that effect so a re-render restores exactly this sentence.
      const key = `${aseg}:${index}`;
      if (key !== lastAppliedKey) {
        lastAppliedKey = key;
        appliedRef.current = { segment: aseg, index };
        applyHighlight(body, aseg, index);
      }

      // Report the highlight on CHANGE (incl. its source), so the logs show when the
      // estimate briefly lit a different sentence than the user's tap.
      if (key !== lastHlKey) {
        lastHlKey = key;
        // Where this highlight change will scroll to (the anchored target just below
        // the sticky bar) + the mode driving it — so "where it scrolls to while
        // holding the scrubber" (mode=seek) is legible, distinct from normal follow.
        const elNow = sentenceEl(body, aseg, index);
        const scrollTarget = elNow ? Math.max(0, scroller.topOf(elNow) - anchorOffset(scroller)) : undefined;
        const mode: "seek" | "follow" | "idle" =
          seekingNow ? "seek" : !ov && now() - userAt < USER_IDLE_MS ? "idle" : "follow";
        onHighlight?.({ segment: aseg, index, source, scrollTarget, scrollFrom: scroller.get(), mode });
      }

      // SEEKING: actively dragging the scrubber. Fast, CONTINUOUS follow to the
      // previewed sentence, bypassing the user-idle suspension below (the drag's own
      // touchmoves set userAt, which would otherwise freeze the scroll). Reset the
      // once-nudge bookkeeping so normal follow resumes cleanly after release.
      if (seekingNow) {
        const el = sentenceEl(body, aseg, index);
        if (el) {
          const target = Math.max(0, scroller.topOf(el) - anchorOffset(scroller));
          const dt = lastFrame ? t - lastFrame : 16;
          eased = reduced ? target : easeStep(eased ?? scroller.get(), target, dt, SEEK_TAU_MS);
          scroller.set(eased);
        }
        nudgedKey = null;
        nudgingKey = null;
        return sched();
      }

      // STAGED paused at the resume point: highlight is painted (above) but we do
      // NOT auto-scroll — opening a passage must not yank the view on first render.
      // Keep `eased` synced so the first real nudge (once playback starts) doesn't jump.
      if (suppress) {
        eased = scroller.get();
        nudgingKey = null;
        return sched();
      }

      // A tap / sentence-seek / scrubber-release (an `ov` override) is a deliberate
      // JUMP, not a content scroll: FORGET any user-idle suspension its own pointerdown
      // just armed. Without this, the moment the override clears (its audio lands and
      // playback advances the estimate a sentence on), the guard below still sees the
      // tap's fresh `userAt` and FREEZES the follow-scroll for USER_IDLE_MS — the view
      // stops halfway down the screen while the highlight walks away from the anchor.
      // Clearing it here (past the staged/seeking early-returns, so a genuine content
      // scroll still suspends) lets the follow keep tracking playback right after a tap.
      if (ov) userAt = -Infinity;

      // User in control — leave the scroll completely alone, and keep `eased`
      // synced to where they are so the next nudge starts from there (no jump).
      // EXCEPTION: an `ov` override means a TAP/SEEK navigated the highlight to this
      // sentence — that's a jump-to intent, not a content scroll, so bring it into
      // view (a quick tap's own pointerdown sets userAt, which would otherwise suppress
      // the very nudge that should reveal the tapped sentence "from afar"). The nudge is
      // still one-shot (nudgedKey), so it won't fight a manual scroll afterwards.
      if (!ov && now() - userAt < USER_IDLE_MS) {
        eased = scroller.get();
        nudgingKey = null;
        return sched();
      }

      // Already nudged this sentence to the top → STOP (no continuous re-anchor).
      if (key === nudgedKey) {
        return sched();
      }

      const el = sentenceEl(body, aseg, index);
      if (!el) {
        return sched();
      }
      // Nudge the sentence's TOP to just below the sticky bar.
      const target = Math.max(0, scroller.topOf(el) - anchorOffset(scroller));

      // Begin a fresh nudge FROM THE CURRENT scroll position (so engaging the
      // auto-scroll never teleports the page to a stale baseline).
      if (key !== nudgingKey) {
        eased = scroller.get();
        nudgingKey = key;
      }
      if (reduced) {
        scroller.set(target);
        nudgedKey = key;
        nudgingKey = null;
        return sched();
      }
      const dt = lastFrame ? t - lastFrame : 16;
      eased = easeStep(eased ?? scroller.get(), target, dt, TAU_MS);
      scroller.set(eased);
      if (Math.abs(eased - target) < 1) {
        // Reached the top → mark done and stop scrolling this sentence.
        nudgedKey = key;
        nudgingKey = null;
      }
      return sched();
    };

    start();
    return () => {
      running = false;
      wakeRef.current = null;
      unsubClock?.();
      cancelAnimationFrame(raf);
      for (const ev of events) window.removeEventListener(ev, onUserAction);
      window.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
      applyHighlight(body, null, 0);
      applyRefining(body, null);
    };
  }, [bodyRef, following]);
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

// Highlight every span of the active sentence; dim the rest of the active
// paragraph; leave other paragraphs untouched. activeSegment === null clears all.
function applyHighlight(body: HTMLElement, activeSegment: number | null, index: number): void {
  const seg =
    activeSegment == null
      ? null
      : body.querySelector<HTMLElement>(`[data-testid="seg-${activeSegment}"]`);

  // Clear stale state outside the active paragraph (and everywhere when idle).
  body.querySelectorAll<HTMLElement>('[data-active-sentence="true"]').forEach((e) => {
    if (!seg || e.closest(`[data-testid="seg-${activeSegment}"]`) !== seg)
      e.removeAttribute("data-active-sentence");
  });
  body.querySelectorAll<HTMLElement>(".ssh-dim").forEach((e) => {
    if (!seg || e.closest(`[data-testid="seg-${activeSegment}"]`) !== seg)
      e.classList.remove("ssh-dim");
  });
  if (!seg) return;

  seg.querySelectorAll<HTMLElement>("[data-sentence]").forEach((span) => {
    const active = Number(span.dataset.sentence) === index;
    span.classList.toggle("ssh-dim", !active);
    if (active) span.setAttribute("data-active-sentence", "true");
    else span.removeAttribute("data-active-sentence");
  });
}

// Toggle `data-refining` on each sentence span per the refining set ("<seg>:<idx>"),
// so it breathes (CSS) until rendered+aligned. Position-independent — spans anywhere
// in the doc are marked, not just the active paragraph. A null/empty set clears all.
// The active spoken sentence is left to the CSS override (it must not breathe).
function applyRefining(body: HTMLElement, refining: Set<string> | null): void {
  body.querySelectorAll<HTMLElement>('[data-sentence]').forEach((span) => {
    const segEl = span.closest<HTMLElement>('[data-testid^="seg-"]');
    const seg = segEl?.dataset.testid?.slice("seg-".length);
    const key = seg != null ? `${seg}:${span.dataset.sentence}` : null;
    const on = key != null && refining != null && refining.has(key);
    if (on) span.setAttribute("data-refining", "true");
    else if (span.hasAttribute("data-refining")) span.removeAttribute("data-refining");
  });
}

function sentenceEl(body: HTMLElement, segment: number, index: number): HTMLElement | null {
  return body.querySelector<HTMLElement>(
    `[data-testid="seg-${segment}"] [data-sentence="${index}"]`
  );
}

// Where the nudged sentence sits: at the TOP of the reading area, clear of the sticky
// top bar — below the masthead BOX (`topInset`), its fade gradient, and a small
// breathing gap (readingScrollAnchor). Anchoring to the box alone tucked the line's top
// ~1px under the fade; clearing the fade too keeps it fully readable.
function anchorOffset(scroller: Scroller): number {
  return readingScrollAnchor(scroller.topInset());
}

// The sticky top bar (.masthead) overlays the scroll area; its bottom edge —
// relative to the scroll area's top origin — is how far down the first visible row
// actually starts. 0 when there's no bar. Its fade gradient (`.masthead::after`) is
// added on top in anchorOffset (readingScrollAnchor).
function mastheadInset(originTop: number): number {
  if (typeof document === "undefined") return 0;
  const m = document.querySelector(".masthead");
  if (!m) return 0;
  return Math.max(0, m.getBoundingClientRect().bottom - originTop);
}

// Find the scrollable ancestor (or fall back to the window) and expose a uniform
// get/set/viewport/topOf interface in that scroll space.
function makeScroller(from: HTMLElement): Scroller {
  let el: HTMLElement | null = from.parentElement;
  while (el) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) break;
    el = el.parentElement;
  }
  let wrote: number | null = null;
  let wroteAt = -Infinity;
  if (!el) {
    return {
      get: () => window.scrollY,
      set: (v) => {
        wrote = v;
        wroteAt = now();
        window.scrollTo(0, v);
      },
      viewport: () => window.innerHeight,
      topOf: (node) => node.getBoundingClientRect().top + window.scrollY,
      topInset: () => mastheadInset(0),
      lastWrite: () => wrote,
      lastWriteAt: () => wroteAt,
    };
  }
  const container = el;
  return {
    get: () => container.scrollTop,
    set: (v) => {
      wrote = v;
      wroteAt = now();
      container.scrollTop = v;
    },
    viewport: () => container.clientHeight,
    topOf: (node) =>
      node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop,
    topInset: () => mastheadInset(container.getBoundingClientRect().top),
    lastWrite: () => wrote,
    lastWriteAt: () => wroteAt,
  };
}
