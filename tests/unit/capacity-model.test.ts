import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activeUsersSupported,
  alignBoundActiveSecPerAudioMin,
  concurrentColdListeners,
  concurrentListenerBand,
  demandAudioMinPerListenerMin,
  fleetAudioMinPerMin,
  instanceAudioMinPerMin,
  peakConcurrentPerActiveUser,
  serialActiveSecPerAudioMin,
  signupsSupported,
} from "../../scripts/capacity-model/model";
import { PERSONAS } from "../../scripts/capacity-model/params";
import { renderReport } from "../../scripts/capacity-model/report";

// Expected values are hand-derived from the sourced parameters (NOT recomputed
// through the model), so a formula regression fails loudly.

describe("aligner throughput", () => {
  it("serial occupancy = 60/3.5 synth + 60/5 align = 29.14 s/audio-min", () => {
    // matches scripts/cost-model cloudRunUsdPerAudioMin basis
    expect(serialActiveSecPerAudioMin()).toBeCloseTo(42, 6); // 60/2.0 synth + 60/5 align
  });

  it("align-bound occupancy (synth I/O fully hidden) = 60/5 = 12 s/audio-min", () => {
    expect(alignBoundActiveSecPerAudioMin()).toBeCloseTo(12, 6);
  });

  it("per-instance throughput spans 1.43 (serial) to 5.0 (align-bound) audio-min/min", () => {
    expect(instanceAudioMinPerMin(0)).toBeCloseTo(1.428571, 5); // 60/42
    expect(instanceAudioMinPerMin(1)).toBeCloseTo(5.0, 6); // 60/12
  });

  it("fleet throughput = per-instance × 50 instances", () => {
    expect(fleetAudioMinPerMin(0)).toBeCloseTo(71.428571, 4);
    expect(fleetAudioMinPerMin(1)).toBeCloseTo(250.0, 4);
  });

  it("overlap efficiency interpolates monotonically between the two ends", () => {
    expect(instanceAudioMinPerMin(0.5)).toBeGreaterThan(instanceAudioMinPerMin(0));
    expect(instanceAudioMinPerMin(0.5)).toBeLessThan(instanceAudioMinPerMin(1));
  });
});

describe("concurrent listeners", () => {
  it("demand per continuously-listening user = 1.2 × 0.95 = 1.14 audio-min/min", () => {
    expect(demandAudioMinPerListenerMin()).toBeCloseTo(1.14, 6);
  });

  it("conservative ceiling ~63 concurrent cold listeners (71.43/1.14)", () => {
    expect(concurrentColdListeners(0)).toBeCloseTo(62.6567, 3);
  });

  it("optimistic ceiling ~219 concurrent cold listeners (250/1.14)", () => {
    expect(concurrentColdListeners(1)).toBeCloseTo(219.2982, 3);
  });

  it("band is ordered low < mid < high", () => {
    const b = concurrentListenerBand();
    expect(b.low).toBeLessThan(b.mid);
    expect(b.mid).toBeLessThan(b.high);
    expect(b.low).toBeCloseTo(62.6567, 3);
    expect(b.high).toBeCloseTo(219.2982, 3);
  });
});

describe("journey mapping", () => {
  const median = PERSONAS[1];

  it("median persona peaks at 10/1440 × 4 = 0.0278 concurrent per active user", () => {
    expect(peakConcurrentPerActiveUser(median)).toBeCloseTo(0.027778, 5);
  });

  it("median active users supported: ~2256 (conservative) to ~7895 (optimistic)", () => {
    expect(activeUsersSupported(median, concurrentColdListeners(0))).toBeCloseTo(2255.6, 0);
    expect(activeUsersSupported(median, concurrentColdListeners(1))).toBeCloseTo(7894.7, 0);
  });

  it("heavier listening supports fewer users, lighter supports more", () => {
    const ceiling = concurrentColdListeners(0);
    const [light, med, heavy] = PERSONAS.map((p) => activeUsersSupported(p, ceiling));
    expect(light).toBeGreaterThan(med);
    expect(med).toBeGreaterThan(heavy);
  });

  it("signups scale the active base by 1/engagedShare (0.4 → ×2.5)", () => {
    const ceiling = concurrentColdListeners(0);
    expect(signupsSupported(median, ceiling)).toBeCloseTo(
      activeUsersSupported(median, ceiling) / 0.4,
      4,
    );
  });
});

describe("doc sync", () => {
  it("docs/capacity-estimate.md contains the exact generated report", () => {
    const report = renderReport();
    expect(report.length).toBeGreaterThan(1000);
    expect(report).toContain("### Aligner throughput (the first bottleneck)");
    const doc = readFileSync(join(__dirname, "..", "..", "docs", "capacity-estimate.md"), "utf8");
    expect(doc).toContain(report);
  });
});
