// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  saveLastSentence,
  clearLastSentence,
  onPlaybackProgress,
} from "@/lib/playback-progress";

// The same-tab progress signal: a mounted "{x}/{n} min listen" label subscribes
// for one snippet id and refreshes the instant playback advances (jsdom gives us
// the `window` + `localStorage` the seam needs).

beforeEach(() => {
  localStorage.clear();
});

describe("onPlaybackProgress", () => {
  it("fires with the new mark when that snippet is saved", () => {
    const cb = vi.fn();
    const off = onPlaybackProgress("snip-1", cb);
    saveLastSentence("snip-1", { seg: 4, sentence: 1 });
    expect(cb).toHaveBeenCalledWith({ seg: 4, sentence: 1 });
    off();
  });

  it("fires with null when that snippet's mark is cleared", () => {
    const cb = vi.fn();
    const off = onPlaybackProgress("snip-1", cb);
    clearLastSentence("snip-1");
    expect(cb).toHaveBeenCalledWith(null);
    off();
  });

  it("ignores saves for OTHER snippet ids", () => {
    const cb = vi.fn();
    const off = onPlaybackProgress("snip-1", cb);
    saveLastSentence("snip-2", { seg: 1, sentence: 0 });
    expect(cb).not.toHaveBeenCalled();
    off();
  });

  it("stops firing after unsubscribe", () => {
    const cb = vi.fn();
    const off = onPlaybackProgress("snip-1", cb);
    off();
    saveLastSentence("snip-1", { seg: 2, sentence: 0 });
    expect(cb).not.toHaveBeenCalled();
  });
});
