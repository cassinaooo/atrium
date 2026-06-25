import { describe, it, expect, beforeEach, vi } from "vitest";
import { getInstallState, setInstallState } from "@/lib/install-storage";
import { defaultInstallState, recordDismissed, recordDenied } from "@/lib/install-gating";

// Minimal in-memory localStorage (vitest runs in the node env — no DOM storage).
function installMemoryStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  } as unknown as Storage);
  return map;
}

describe("install-storage", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns a clean default when nothing is stored", () => {
    installMemoryStorage();
    expect(getInstallState()).toEqual(defaultInstallState());
  });

  it("round-trips a dismissed state with its timestamp", () => {
    installMemoryStorage();
    const s = recordDismissed(1_700_000_000_000);
    setInstallState(s);
    expect(getInstallState()).toEqual(s);
  });

  it("round-trips a permanent denial", () => {
    installMemoryStorage();
    setInstallState(recordDenied());
    expect(getInstallState()).toEqual(recordDenied());
  });

  it("falls back to default on a corrupt value", () => {
    const map = installMemoryStorage();
    map.set("install.state", "{not json");
    expect(getInstallState()).toEqual(defaultInstallState());
  });

  it("degrades to default (never throws) when storage is unavailable", () => {
    vi.unstubAllGlobals(); // no localStorage at all
    expect(() => getInstallState()).not.toThrow();
    expect(getInstallState()).toEqual(defaultInstallState());
    expect(() => setInstallState(recordDenied())).not.toThrow();
  });
});
