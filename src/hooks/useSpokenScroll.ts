import { useEffect, useRef, type RefObject } from "react";
import { activeSentence } from "@/lib/sentence-split";
import { followTarget, easeStep } from "@/lib/smooth-follow";

// Drives spoken-SENTENCE highlighting + continuous follow-scroll over the
// paragraph blocks rendered by SnippetView. The sentence <span data-sentence=k>
// markup is baked into the HTML React renders (see wrap-sentences); this hook
// only reads the per-segment weights and toggles highlight/scroll imperatively.
//
// The audio engine only gives PER-PARAGRAPH time (no word timestamps), so the
// active sentence is ESTIMATED: each paragraph's playback progress is mapped onto
// its length-weighted sentences. A rAF loop extrapolates time between the ~4Hz
// timeupdate events, moves the highlight (dimming the spoken sentence's mates),
// and eases the scroll so the spoken line stays anchored ~1/3 down the viewport —
// a glide, not a per-sentence jump.

const ANCHOR_RATIO = 0.33; // spoken line sits ~1/3 from the top
const TAU_MS = 220; // scroll easing time constant (smaller = snappier)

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
    let scroller: Scroller | null = null;

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const { activeSegment: seg, duration: dur, isPlaying: playing, weights: w } = live.current;
      if (seg == null) return;

      const sw = w[seg] ?? [];
      const est =
        playing && clock.current.at
          ? clock.current.time + (t - clock.current.at) / 1000
          : clock.current.time;
      const progress = dur > 0 ? Math.min(1, Math.max(0, est / dur)) : 0;
      const { index, fraction } = activeSentence(sw, progress);

      // Re-applied every frame so a React re-render that rewrites the paragraph
      // HTML (and drops our classes) self-heals on the next tick.
      applyHighlight(body, seg, index);

      if (!playing) {
        lastFrame = t;
        return;
      }

      scroller ??= makeScroller(body);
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
