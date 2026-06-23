// Undo/redo history for the passage editor's content.
//
// A plain controlled <textarea> loses the browser's native undo stack the moment
// we drive its value through React state (and on touch there's no Ctrl/⌘+Z
// anyway — hence the dock's Undo/Redo buttons). This is a small, pure
// past/present/future model so the wiring in SnippetEditor stays declarative and
// the merge/cap behaviour is unit-tested without a DOM.
//
// Snapshots carry the selection too, so undo restores the caret where the edit
// happened. Typing is COALESCED into bursts by the caller (see `record`'s
// `coalesce` flag) so one undo reverts a word/burst, not a single keystroke.

export interface Snapshot {
  value: string;
  selStart: number;
  selEnd: number;
}

export interface History {
  past: Snapshot[];
  present: Snapshot;
  future: Snapshot[];
}

// Cap the depth so a long editing session can't grow the stack unbounded.
const CAP = 200;

export function initHistory(present: Snapshot): History {
  return { past: [], present, future: [] };
}

// Fold a new snapshot into the history.
// - selection-only change (same value): update present in place, no undo step.
// - coalesce=true: replace present without checkpointing (continue a typing burst).
// - coalesce=false: checkpoint the current present into `past` (a new undo step).
// Any real edit clears the redo (`future`) stack.
export function record(h: History, next: Snapshot, coalesce: boolean): History {
  if (next.value === h.present.value) {
    return { ...h, present: next };
  }
  if (coalesce) {
    return { past: h.past, present: next, future: [] };
  }
  const past = [...h.past, h.present];
  if (past.length > CAP) past.shift();
  return { past, present: next, future: [] };
}

export function undo(h: History): History {
  if (!h.past.length) return h;
  const present = h.past[h.past.length - 1];
  return { past: h.past.slice(0, -1), present, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (!h.future.length) return h;
  const present = h.future[0];
  return { past: [...h.past, h.present], present, future: h.future.slice(1) };
}

export const canUndo = (h: History): boolean => h.past.length > 0;
export const canRedo = (h: History): boolean => h.future.length > 0;
