import { describe, it, expect } from "vitest";
import { CARD_RADIUS, innerRadius, outerRadius } from "@/lib/nested-radius";

describe("nested-radius", () => {
  it("anchors the card radius at 4px", () => {
    expect(CARD_RADIUS).toBe(4);
  });

  describe("innerRadius", () => {
    it("subtracts the padding from the outer radius", () => {
      expect(innerRadius(16, 4)).toBe(12);
      expect(innerRadius(10, 2)).toBe(8);
    });

    it("returns 0 when padding equals the outer radius", () => {
      expect(innerRadius(8, 8)).toBe(0);
    });

    it("clamps to 0 (never negative) when padding exceeds the outer radius", () => {
      // The real card case: 4px radius, 12px padding -> square inner corner.
      expect(innerRadius(CARD_RADIUS, 12)).toBe(0);
      expect(innerRadius(4, 100)).toBe(0);
    });

    it("throws on non-finite input", () => {
      expect(() => innerRadius(NaN, 4)).toThrow();
      expect(() => innerRadius(4, Infinity)).toThrow();
    });
  });

  describe("outerRadius", () => {
    it("adds the padding to the inner radius (inverse of innerRadius)", () => {
      expect(outerRadius(12, 4)).toBe(16);
      expect(outerRadius(0, 4)).toBe(4);
    });

    it("round-trips with innerRadius when no clamping occurs", () => {
      const outer = 20;
      const padding = 6;
      expect(outerRadius(innerRadius(outer, padding), padding)).toBe(outer);
    });
  });
});
