import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The loading skeletons must read as clearly active, not "nothing is happening".
// Tailwind's stock `animate-pulse` only dips opacity 1 -> 0.5 (a 0.5 swing) over
// 2s on near-white fills, which is imperceptible. We replace it with a custom
// `skeleton-pulse` that is ~30% stronger (a deeper opacity trough on a faster
// cadence) and pair it with darker fills so the bigger swing is visible. These
// guards fail the build if a future edit silently softens the loading state back
// toward invisibility (same class of regression guard as csp-telemetry).
const CSS = readFileSync(resolve(__dirname, "../../src/app/globals.css"), "utf8");
const SKELETONS = readFileSync(resolve(__dirname, "../../src/components/skeletons.tsx"), "utf8");
const SNIPPET_LOADING = readFileSync(resolve(__dirname, "../../src/app/snippets/[id]/loading.tsx"), "utf8");

// Tailwind's stock animate-pulse, for reference: opacity 1 <-> 0.5 over 2s.
const STOCK_MIN_OPACITY = 0.5;
const STOCK_SWING = 1 - STOCK_MIN_OPACITY; // 0.5
const STOCK_DURATION_S = 2;

describe("skeleton-pulse keyframe (≈30% stronger than stock animate-pulse)", () => {
  const kfStart = CSS.indexOf("@keyframes skeleton-pulse");
  const kfBlock = kfStart >= 0 ? CSS.slice(kfStart, kfStart + 300) : "";
  const opacities = [...kfBlock.matchAll(/opacity:\s*([\d.]+)/g)].map((m) => parseFloat(m[1]));
  const minOpacity = opacities.length ? Math.min(...opacities) : NaN;

  const skeletonRule = CSS.match(/\.skeleton\s*\{[^}]*\}/)?.[0] ?? "";
  const durMatch = skeletonRule.match(/animation:[^;]*?([\d.]+)s/);
  const durationS = durMatch ? parseFloat(durMatch[1]) : NaN;

  it("defines a @keyframes skeleton-pulse with opacity stops", () => {
    expect(kfStart).toBeGreaterThanOrEqual(0);
    expect(opacities.length).toBeGreaterThan(0);
  });

  it("dips at least ~30% deeper than stock (swing >= 0.65, min opacity <= 0.35)", () => {
    expect(minOpacity).toBeLessThanOrEqual(0.35);
    const swing = 1 - minOpacity;
    expect(swing).toBeGreaterThanOrEqual(STOCK_SWING * 1.3 - 1e-9); // 0.5 * 1.3 = 0.65
  });

  it("defines a .skeleton utility class bound to the keyframe", () => {
    expect(skeletonRule).toMatch(/skeleton-pulse/);
    expect(skeletonRule).toMatch(/infinite/);
  });

  it("runs on a faster cadence than the stock 2s", () => {
    expect(durMatch).not.toBeNull();
    expect(durationS).toBeLessThan(STOCK_DURATION_S);
    expect(durationS).toBeCloseTo(1.4, 1);
  });
});

describe("skeleton components adopt the stronger pulse + darker fills", () => {
  it("no longer use Tailwind's stock animate-pulse", () => {
    expect(SKELETONS).not.toMatch(/animate-pulse/);
    expect(SNIPPET_LOADING).not.toMatch(/animate-pulse/);
  });

  it("apply the custom `skeleton` class on the placeholder boxes", () => {
    expect(SKELETONS).toMatch(/className="[^"]*\bskeleton\b[^"]*"/);
    // The snippet loading screen shows the strong-pulse skeleton via the shared
    // SnippetViewSkeleton component (which carries the `skeleton` class).
    expect(SNIPPET_LOADING).toMatch(/SnippetViewSkeleton|className="[^"]*\bskeleton\b[^"]*"/);
  });

  it("use darker fills than the near-invisible gray-100", () => {
    // The bigger opacity swing is only perceptible on a fill that contrasts with
    // the gray-50/white page background, so no pulsing box stays at gray-100.
    expect(SKELETONS).not.toMatch(/bg-gray-100/);
  });
});
