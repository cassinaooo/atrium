import { describe, it, expect } from "vitest";
import { firstName, avatarInitial } from "@/lib/display-name";

describe("firstName", () => {
  it("returns the first whitespace-delimited token", () => {
    expect(firstName("Alice Smith")).toBe("Alice");
    expect(firstName("Alice")).toBe("Alice");
    expect(firstName("  Bob   Jones  ")).toBe("Bob");
    expect(firstName("Mary Jane Watson")).toBe("Mary");
  });
  it("falls back gracefully on empty / null", () => {
    expect(firstName("")).toBe("Someone");
    expect(firstName(null)).toBe("Someone");
    expect(firstName("   ")).toBe("Someone");
  });
});

describe("avatarInitial", () => {
  it("is the uppercased first letter of the name", () => {
    expect(avatarInitial("alice")).toBe("A");
    expect(avatarInitial("Bob Jones")).toBe("B");
  });
  it("falls back to ? when empty", () => {
    expect(avatarInitial("")).toBe("?");
    expect(avatarInitial(null)).toBe("?");
  });
});
