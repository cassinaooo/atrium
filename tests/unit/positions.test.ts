import { describe, it, expect } from "vitest";
import { between } from "@/lib/positions";

describe("between()", () => {
  it("returns 0 when both bounds are null (empty list)", () => {
    expect(between(null, null)).toBe(0);
  });

  it("returns hi − 1 when lo is null (insert at top)", () => {
    expect(between(null, 5)).toBe(4);
    expect(between(null, 0)).toBe(-1);
    expect(between(null, -2)).toBe(-3);
  });

  it("returns lo + 1 when hi is null (append at bottom)", () => {
    expect(between(3, null)).toBe(4);
    expect(between(-2, null)).toBe(-1);
    expect(between(0, null)).toBe(1);
  });

  it("returns the midpoint between two values (insert between items)", () => {
    expect(between(0, 2)).toBe(1);
    expect(between(1, 3)).toBe(2);
    expect(between(-1, 1)).toBe(0);
  });

  it("handles fractional midpoints (deep nesting)", () => {
    expect(between(0, 1)).toBe(0.5);
    expect(between(0, 0.5)).toBe(0.25);
    expect(between(0.5, 1)).toBe(0.75);
  });
});
