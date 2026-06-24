import { describe, it, expect } from "vitest";
import {
  initHistory,
  record,
  undo,
  redo,
  canUndo,
  canRedo,
  type Snapshot,
} from "@/lib/editor-history";

const snap = (value: string, caret = value.length): Snapshot => ({
  value,
  selStart: caret,
  selEnd: caret,
});

describe("editor-history", () => {
  it("starts with nothing to undo or redo", () => {
    const h = initHistory(snap(""));
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
  });

  it("checkpoints a non-coalesced edit and undoes back to it", () => {
    let h = initHistory(snap("a"));
    h = record(h, snap("ab"), false);
    expect(canUndo(h)).toBe(true);
    h = undo(h);
    expect(h.present.value).toBe("a");
    h = redo(h);
    expect(h.present.value).toBe("ab");
  });

  it("coalesces a typing burst into a single undo step", () => {
    let h = initHistory(snap("a"));
    h = record(h, snap("ab"), false); // first keystroke of the burst → checkpoint "a"
    h = record(h, snap("abc"), true); // continue burst
    h = record(h, snap("abcd"), true);
    expect(h.present.value).toBe("abcd");
    h = undo(h); // one undo reverts the whole burst to "a"
    expect(h.present.value).toBe("a");
    expect(canUndo(h)).toBe(false);
  });

  it("a new edit after undo clears the redo stack", () => {
    let h = initHistory(snap("a"));
    h = record(h, snap("ab"), false);
    h = undo(h);
    expect(canRedo(h)).toBe(true);
    h = record(h, snap("aX"), false);
    expect(canRedo(h)).toBe(false);
    expect(h.present.value).toBe("aX");
  });

  it("a selection-only change updates present without creating an undo step", () => {
    let h = initHistory(snap("hello", 0));
    h = record(h, snap("hello", 3), false);
    expect(canUndo(h)).toBe(false);
    expect(h.present.selStart).toBe(3);
  });

  it("restores the selection captured in each snapshot", () => {
    let h = initHistory({ value: "ab", selStart: 2, selEnd: 2 });
    h = record(h, { value: "abc", selStart: 3, selEnd: 3 }, false);
    h = undo(h);
    expect(h.present).toEqual({ value: "ab", selStart: 2, selEnd: 2 });
  });

  it("undo/redo on an empty stack are no-ops", () => {
    const h = initHistory(snap("x"));
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });
});
