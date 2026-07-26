import { describe, it, expect, vi } from "vitest";
import { createPlayerClock } from "@/lib/player-clock";

describe("createPlayerClock", () => {
  it("starts at 0 and reads back the latest set value", () => {
    const c = createPlayerClock();
    expect(c.getTime()).toBe(0);
    c.set(3.5);
    expect(c.getTime()).toBe(3.5);
  });

  it("notifies subscribers on a real change only (dedupes identical reports)", () => {
    const c = createPlayerClock();
    const cb = vi.fn();
    c.subscribe(cb);
    c.set(1);
    c.set(1); // identical → no notification (the poll reports the same value at rest)
    c.set(2);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("reset() returns to 0 and notifies once (and is a no-op when already 0)", () => {
    const c = createPlayerClock();
    const cb = vi.fn();
    c.subscribe(cb);
    c.reset(); // already 0 → no notify
    expect(cb).not.toHaveBeenCalled();
    c.set(5);
    c.reset();
    expect(c.getTime()).toBe(0);
    expect(cb).toHaveBeenCalledTimes(2); // set(5) + reset
  });

  it("unsubscribe stops further notifications", () => {
    const c = createPlayerClock();
    const cb = vi.fn();
    const off = c.subscribe(cb);
    c.set(1);
    off();
    c.set(2);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
