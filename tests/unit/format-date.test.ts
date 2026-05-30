import { describe, it, expect } from "vitest";
import { formatCardDate } from "@/lib/format-date";

describe("formatCardDate", () => {
  it("formats a same-year date as month + day (no year)", () => {
    const thisYear = new Date().getFullYear();
    const out = formatCardDate(`${thisYear}-05-30T12:00:00Z`);
    expect(out).toMatch(/May/);
    expect(out).toMatch(/30/);
    expect(out).not.toMatch(/\d{4}/); // no year
  });

  it("includes the year for an older date", () => {
    const out = formatCardDate("2019-01-15T12:00:00Z");
    expect(out).toMatch(/2019/);
  });

  it("returns empty string for missing or invalid input", () => {
    expect(formatCardDate(null)).toBe("");
    expect(formatCardDate(undefined)).toBe("");
    expect(formatCardDate("not-a-date")).toBe("");
  });
});
