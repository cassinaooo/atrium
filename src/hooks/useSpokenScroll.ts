import { useEffect, useRef, type RefObject } from "react";
import { activeSentence, dampIndex } from "@/lib/sentence-split";
import { followTarget, easeStep, effectiveDuration } from "@/lib/smooth-follow";

// Drives spoken-SENTENCE highlighting + continuous follow-scroll over the
// paragraph blocks rendered by SnippetView. The sentence <span data-sentence=k>
// markup is baked into the HTML React renders (see wrap-sentences); this hook
// only reads the per-segment weights and toggles highlight/scroll imperatively.
//
// The audio engine only gives PER-PARAGRAPH time (no word timestamps), so the
// active sentence is ESTIMATED: each paragraph's playback progress is mapped onto
// its length-weighted sentences. A rAF loop extrapolates time between the ~4Hz
// timeupdate events, moves the highlight (dimming the spoken sentence's mates),
// and eases the scroll so the spoken line stays anchored ~1/4 down the viewport —
// a glide, not a per-sentence jump.

const ANCHOR_RATIO = 0.25; // spoken line sits ~1/4 from the top
const TAU_MS = 220; // scroll easing time constant (smaller = snappier)
// After a manual scroll, hand control to the user for this long before resuming
// the auto-follow (so you can read ahead without being yanked back).
const USER_SCROLL_GRACE_MS = 4000;
// Cap how far we extrapolate time past the last `timeupdate`. timeupdate fires
// ~4Hz, so a small cap smooths the gaps; without it, a streaming stall (updates
// stop while still "playing") would let the estimate race to the paragraph's end
// and snap back when playback resumes.
const MAX_EXTRAPOLATION_S = 1;

interface Options {
  bodyRef: RefObject<HTMLElement | null>;
  activeSegment: number | null; // playing paragraph index, or null when not this snippet
  currentTime: number; // per-track playback time (s)
  duration: number; // per-track duration (s); 0/NaN until known
  isPlaying: boolean;
  weights: number[][]; // per-segment sentence weights (index === segment index)
}

type Scroller = {
  get(): number;
  set(v: number): void;
  viewport(): number;
  topOf(el: Element): number;
};

export function useSpokenScroll({
  bodyRef,
  activeSegment,
  currentTime,
  duration,
  isPlaying,
  weights,
}: Options): void {
  // Live state mirrored into a ref so the rAF loop reads fresh values without
  // re-subscribing every render. (Mirrored in an effect, not during render.)
  const live = useRef({ activeSegment, duration, isPlaying, weights });
  useEffect(() => {
    live.current = { activeSegment, duration, isPlaying, weights };
  });

  // Last known time + the timestamp we learned it, for extrapolation.
  const clock = useRef({ time: 0, at: 0 });
  useEffect(() => {
    clock.current = { time: currentTime, at: now() };
  }, [currentTime]);

  const following = activeSegment != null;

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (!following) {
      applyHighlight(body, null, 0);
      return;
    }

    const reduced =
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let lastFrame = 0;
    let eased: number | null = null;
    let lastScrolledIdx = -1;
    let shownSeg = -1;
    let shownIdx = -1; // damped sentence floor within the current paragraph
    let scroller: Scroller | null = null;
    let userScrollAt = -Infinity;

    // Manual scroll hands control to the user for a grace window. Our own
    // programmatic scrolling fires "scroll" (not listened to) — never these — so
    // there are no false positives.
    const onUserScroll = () => {
      userScrollAt = now();
    };
    window.addEventListener("wheel", onUserScroll, { passive: true });
    window.addEventListener("touchstart", onUserScroll, { passive: true });
    window.addEventListener("touchmove", onUserScroll, { passive: true });

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const { activeSegment: seg, duration: rawDur, isPlaying: playing, weights: w } = live.current;
      if (seg == null) return;

      const sw = w[seg] ?? [];
      const dur = effectiveDuration(rawDur, sw);
      const elapsed = playing && clock.current.at ? (t - clock.current.at) / 1000 : 0;
      const est = clock.current.time + Math.min(Math.max(0, elapsed), MAX_EXTRAPOLATION_S);
      const progress = dur > 0 ? Math.min(1, Math.max(0, est / dur)) : 0;
      const raw = activeSentence(sw, progress);

      scroller ??= makeScroller(body);
      // Re-baseline the eased position when the paragraph changes (tap / advance)
      // so the glide always starts from where the view actually is, and reset the
      // sentence floor so damping is scoped to this paragraph.
      if (seg !== shownSeg) {
        eased = scroller.get();
        shownSeg = seg;
        shownIdx = -1;
      }

      // Damp the estimated index so jitter in the (non-monotonic) time estimate
      // can't bounce the highlight backward a sentence each frame — the flicker.
      const index = dampIndex(shownIdx, raw.index);
      shownIdx = index;
      // When we hold against a backward dip, the real progress is below the held
      // sentence, so anchor the scroll at its start rather than using the raw
      // (lower sentence's) fraction.
      const fraction = raw.index === index ? raw.fraction : 0;

      // Re-applied every frame so a React re-render that rewrites the paragraph
      // HTML (and drops our classes) self-heals on the next tick.
      applyHighlight(body, seg, index);

      if (!playing) {
        lastFrame = t;
        return;
      }

      // User is scrolling (or just did) — don't fight them; track their position
      // so we resume from there once the grace window lapses.
      if (t - userScrollAt < USER_SCROLL_GRACE_MS) {
        eased = scroller.get();
        lastScrolledIdx = index;
        lastFrame = t;
        return;
      }

      const el = sentenceEl(body, seg, index);
      if (!el) {
        lastFrame = t;
        return;
      }

      if (reduced) {
        // Discrete instant jump on each sentence change only.
        if (index !== lastScrolledIdx) {
          scroller.set(
            followTarget({
              activeTop: scroller.topOf(el),
              nextTop: null,
              fraction: 0,
              anchorPx: scroller.viewport() * ANCHOR_RATIO,
            })
          );
          lastScrolledIdx = index;
        }
        lastFrame = t;
        return;
      }

      // Next sentence — within this paragraph, else the next paragraph's first —
      // so the target keeps gliding across the boundary.
      const next = sentenceEl(body, seg, index + 1) ?? sentenceEl(body, seg + 1, 0);
      const anchorPx = scroller.viewport() * ANCHOR_RATIO;
      const target = followTarget({
        activeTop: scroller.topOf(el),
        nextTop: next ? scroller.topOf(next) : null,
        fraction,
        anchorPx,
      });
      eased ??= scroller.get();
      const dt = lastFrame ? t - lastFrame : 16;
      eased = easeStep(eased, target, dt, TAU_MS);
      scroller.set(eased);
      lastFrame = t;
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("wheel", onUserScroll);
      window.removeEventListener("touchstart", onUserScroll);
      window.removeEventListener("touchmove", onUserScroll);
      applyHighlight(body, null, 0);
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

function sentenceEl(body: HTMLElement, segment: number, index: number): HTMLElement | null {
  return body.querySelector<HTMLElement>(
    `[data-testid="seg-${segment}"] [data-sentence="${index}"]`
  );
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
  if (!el) {
    return {
      get: () => window.scrollY,
      set: (v) => window.scrollTo(0, v),
      viewport: () => window.innerHeight,
      topOf: (node) => node.getBoundingClientRect().top + window.scrollY,
    };
  }
  const container = el;
  return {
    get: () => container.scrollTop,
    set: (v) => {
      container.scrollTop = v;
    },
    viewport: () => container.clientHeight,
    topOf: (node) =>
      node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop,
  };
}
