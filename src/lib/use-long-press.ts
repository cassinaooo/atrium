import { useCallback, useRef } from "react";

export interface LongPressOptions {
  // How long the press must be held before it counts (ms).
  delay?: number;
  // How far the pointer may drift and still count as a "still" hold (px).
  // Deliberately generous so a clumsy/jittery finger still triggers.
  moveTolerance?: number;
}

// Long-press detector that coexists with both the horizontal swipe gesture
// (@use-gesture/react) and drag-to-reorder (dnd-kit, which picks up after a
// 500ms hold). The decision is made on pointer-UP: fire only if the press was
// held long enough AND the pointer never moved beyond the tolerance. That way:
//   * hold still then release      -> long-press (open Share)
//   * hold still then drag         -> movement cancels it -> dnd-kit reorders
//   * quick horizontal flick       -> movement cancels it -> swipe handles it
// Attach the handlers to the card's OUTER container (not the swipe element) so
// they don't clobber use-gesture's own pointer handlers; pointer events bubble
// up to it even while the inner element has pointer capture.
export function useLongPress(onLongPress: () => void, opts: LongPressOptions = {}) {
  const { delay = 500, moveTolerance = 14 } = opts;

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPos = useRef<{ x: number; y: number } | null>(null);
  const heldLongEnough = useRef(false);
  const moved = useRef(false);
  // True for exactly one trailing click after a long-press fires, so the card
  // can suppress its tap-to-open.
  const consumedRef = useRef(false);

  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    startPos.current = null;
    heldLongEnough.current = false;
    moved.current = false;
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      reset();
      startPos.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        heldLongEnough.current = true;
      }, delay);
    },
    [delay, reset]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!startPos.current) return;
      const dx = e.clientX - startPos.current.x;
      const dy = e.clientY - startPos.current.y;
      if (Math.hypot(dx, dy) > moveTolerance) {
        moved.current = true;
        if (timer.current) {
          clearTimeout(timer.current);
          timer.current = null;
        }
      }
    },
    [moveTolerance]
  );

  const onPointerUp = useCallback(() => {
    if (heldLongEnough.current && !moved.current) {
      consumedRef.current = true;
      onLongPress();
    }
    reset();
  }, [onLongPress, reset]);

  const onPointerCancel = useCallback(() => reset(), [reset]);

  return {
    longPressHandlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
    consumedRef,
  };
}
