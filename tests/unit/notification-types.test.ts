import { describe, it, expect } from "vitest";
import {
  NOTIFICATION_TYPES,
  defaultPrefs,
  anyEnabled,
  prefsEqual,
} from "@/lib/notification-types";

describe("notification type registry", () => {
  it("is data-driven and carries the verbatim copy for the 'shared' type", () => {
    const shared = NOTIFICATION_TYPES.find((t) => t.key === "shared");
    expect(shared).toBeDefined();
    expect(shared!.title).toBe("Shared with me");
    expect(shared!.description).toBe("Content sent by friends");
  });

  it("every type has a unique key", () => {
    const keys = NOTIFICATION_TYPES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("prefs helpers", () => {
  it("defaults every type to on", () => {
    const prefs = defaultPrefs();
    for (const t of NOTIFICATION_TYPES) expect(prefs[t.key]).toBe(true);
  });

  it("anyEnabled is true when at least one type is on", () => {
    expect(anyEnabled(defaultPrefs())).toBe(true);
  });

  it("anyEnabled is false only when every type is explicitly off", () => {
    const allOff = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t.key, false]));
    expect(anyEnabled(allOff)).toBe(false);
  });

  it("treats a missing key as on (default-on)", () => {
    expect(anyEnabled({})).toBe(true);
  });
});

describe("prefsEqual", () => {
  it("is true for identical pref sets", () => {
    expect(prefsEqual(defaultPrefs(), defaultPrefs())).toBe(true);
  });

  it("is false when a type flips", () => {
    expect(prefsEqual({ shared: true }, { shared: false })).toBe(false);
  });

  it("treats a missing key the same as on (default-on)", () => {
    expect(prefsEqual({}, { shared: true })).toBe(true);
    expect(prefsEqual({}, { shared: false })).toBe(false);
  });
});
