import { useEffect, useRef, type RefObject } from "react";
import { activeSentence } from "@/lib/sentence-split";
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
// Faster easing for the override (sentence tap / seeker drag) so the highlighted
// line is brought into view promptly without an abrupt jump.
const OVERRIDE_TAU_MS = 90;
// After a manual scroll, hand control to the user for this long before resuming
// the auto-follow (so you can read ahead without being yanked back).
const USER_SCROLL_GRACE_MS = 4000;
// Cap how far we extrapolate time past the last `timeupdate`. timeupdate fires
// ~4Hz, so a small cap smooths the gaps; without it, a streaming stall (updates
// stop while still "playing") would let the estimate race to the paragraph's end
// and snap back when playback resumes.
const MAX_EXTRAPOLATION_S = 1;
// Hard bounds on the eased scroll so the spoken sentence is NEVER off-screen,
// even if the glide lags a long sentence or a paragraph jump: keep its start at
// least this far below the top and its start at least this far above the bottom.
const TOP_MARGIN_PX = 8;
const BOTTOM_MARGIN_PX = 40;

interface Options {
  bodyRef: RefObject<HTMLElement | null>;
  activeSegment: number | null; // playing paragraph index, or null when not this snippet
  currentTime: number; // per-track playback time (s)
  duration: number; // per-track duration (s); 0/NaN until known
  isPlaying: boolean;
  weights: number[][]; // per-segment sentence weights (index === segment index)
  // When set, PIN the highlight to this exact sentence and snap-scroll it into
  // view, ignoring the time estimate. Used while a tapped sentence we don't yet
  // have audio for is being synthesized — the highlight jumps immediately, then
  // playback resumes there once it's ready and the override is cleared.
  override?: { segment: number; index: number } | null;
}

type Scroller = {
  get(): number;
  set(v: number): void;
  viewport(): number;
  topOf(el: Element): number;
  // Height of the sticky top bar (masthead) overlapping the top of the scroll
  // area — the spoken line must stay BELOW it to be visible.
  topInset(): number;
};

export function useSpokenScroll({
  bodyRef,
  activeSegment,
  currentTime,
  duration,
  isPlaying,
  weights,
  override,
}: Options): void {
  // Live state mirrored into a ref so the rAF loop reads fresh values without
  // re-subscribing every render. (Mirrored in an effect, not during render.)
  const live = useRef({ activeSegment, duration, isPlaying, weights, override });
  useEffect(() => {
    live.current = { activeSegment, duration, isPlaying, weights, override };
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
      const { activeSegment: seg, duration: rawDur, isPlaying: playing, weights: w, override: ov } = live.current;
      if (seg == null) return;

      scroller ??= makeScroller(body);

      // Override: a tapped/seeker-dragged sentence — pin the highlight there and
      // glide it into view quickly (smooth, not an instant jump), ignoring the
      // playback estimate until the override clears.
      if (ov && ov.segment === seg) {
        applyHighlight(body, seg, ov.index);
        const el = sentenceEl(body, seg, ov.index);
        if (el) {
          const target = scroller.topOf(el) - anchorOffset(scroller);
          eased ??= scroller.get();
          const dt = lastFrame ? t - lastFrame : 16;
          eased = easeStep(eased, target, dt, OVERRIDE_TAU_MS);
          scroller.set(eased);
        }
        lastFrame = t;
        return;
      }

      const sw = w[seg] ?? [];
      const dur = effectiveDuration(rawDur, sw);
      const elapsed = playing && clock.current.at ? (t - clock.current.at) / 1000 : 0;
      const est = clock.current.time + Math.min(Math.max(0, elapsed), MAX_EXTRAPOLATION_S);
      const progress = dur > 0 ? Math.min(1, Math.max(0, est / dur)) : 0;
      const { index, fraction } = activeSentence(sw, progress);

      // Re-applied every frame as a self-heal: if a React re-render ever rewrites
      // the paragraph HTML and drops our classes, the next tick restores them.
      // (The reading body is memoized so this normally doesn't happen — see
      // SnippetView — but the rAF re-apply keeps it robust.)
      applyHighlight(body, seg, index);

      scroller ??= makeScroller(body);
      // Re-baseline the eased position when the paragraph changes (tap / advance)
      // so the glide always starts from where the view actually is.
      if (seg !== shownSeg) {
        eased = scroller.get();
        shownSeg = seg;
      }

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
              anchorPx: anchorOffset(scroller),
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
      const anchorPx = anchorOffset(scroller);
      const target = followTarget({
        activeTop: scroller.topOf(el),
        nextTop: next ? scroller.topOf(next) : null,
        fraction,
        anchorPx,
      });
      eased ??= scroller.get();
      const dt = lastFrame ? t - lastFrame : 16;
      eased = easeStep(eased, target, dt, TAU_MS);
      // Safety clamp: the spoken sentence's start must stay on screen AND below the
      // sticky top bar. The glide can lag behind a very long sentence (or a
      // paragraph jump); without this the highlighted line can sit off the bottom
      // edge or behind the masthead.
      const vp = scroller.viewport();
      const top = scroller.topOf(el);
      const maxScroll = top - scroller.topInset() - TOP_MARGIN_PX;
      const minScroll = top - vp + BOTTOM_MARGIN_PX;
      if (maxScroll >= minScroll) eased = Math.min(Math.max(eased, minScroll), maxScroll);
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

// How far below the scroll-area top to anchor the spoken line: the usual
// ANCHOR_RATIO, but never above the sticky top bar (so it stays visible).
function anchorOffset(scroller: Scroller): number {
  return Math.max(scroller.viewport() * ANCHOR_RATIO, scroller.topInset() + TOP_MARGIN_PX);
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
      topInset: () => mastheadInset(0),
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
    topInset: () => mastheadInset(container.getBoundingClientRect().top),
  };
}

// The sticky top bar (`.masthead`) overlays the top of the scroll area, so its
// bottom edge — relative to the scroll area's top origin — is how far down the
// first visible row actually starts. 0 when there's no bar.
function mastheadInset(originTop: number): number {
  if (typeof document === "undefined") return 0;
  const m = document.querySelector(".masthead");
  if (!m) return 0;
  return Math.max(0, m.getBoundingClientRect().bottom - originTop);
}
