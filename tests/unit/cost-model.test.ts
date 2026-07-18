import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cloudRunUsdPerAudioMin,
  costPerListenedMin,
  funnelStageCost,
  grossMargin,
  includedListenedMinutes,
  netMonthlyRevenue,
  personaMonthlyCost,
  priceForTargetMargin,
  refineUsdPerCall,
  synthUsdPerAudioMin,
} from "../../scripts/cost-model/model";
import { FUNNEL, PERSONAS, SCENARIOS } from "../../scripts/cost-model/params";
import { renderReport } from "../../scripts/cost-model/report";

// Expected values below are hand-derived from the sourced parameters
// (NOT recomputed through the model), so a formula regression fails loudly.

const base = SCENARIOS[0]; // current model $20/MTok, empirical 48 tok/s

describe("unit conversions", () => {
  it("synthesis $/audio-min: 48 tok/s * 60 * $20/1M + 190 text tok * $1/1M", () => {
    // 2880 * 20 / 1e6 = 0.0576; + 0.00019 = 0.05779
    expect(synthUsdPerAudioMin(base)).toBeCloseTo(0.05779, 6);
  });

  it("cheapest scenario synthesis is $0.01519/audio-min (25 tok/s at $10/1M)", () => {
    const cheapest = SCENARIOS[3];
    // 1500 * 10 / 1e6 = 0.015; + 0.00019
    expect(synthUsdPerAudioMin(cheapest)).toBeCloseTo(0.01519, 6);
  });

  it("Cloud Run: (4 vCPU + 4 GiB) for 60/3.5 synth + 60/5 align seconds", () => {
    // 0.000106 $/s * 29.142857 s = 0.00308914
    expect(cloudRunUsdPerAudioMin()).toBeCloseTo(0.00308914, 7);
  });

  it("all-in base cost per listened minute ~ $0.0695", () => {
    // 1.2 * 0.95 * (0.05779 + 0.00308914 + 0.00000975) + 0.00010986
    expect(costPerListenedMin(base)).toBeCloseTo(0.069523, 5);
  });

  it("refine call on a mean 53,688-char doc costs ~ $0.0376", () => {
    // 13422 tokens * ($0.30 + $2.50) / 1e6
    expect(refineUsdPerCall()).toBeCloseTo(0.0375816, 6);
  });
});

describe("revenue and margin math", () => {
  it("net of Stripe at the live $3.99 price is $3.55", () => {
    // 3.99 * (1 - 0.029 - 0.007) - 0.30
    expect(netMonthlyRevenue(3.99)).toBeCloseTo(3.54636, 5);
  });

  it("priceForTargetMargin inverts grossMargin", () => {
    for (const margin of [0, 0.5, 0.7]) {
      const price = priceForTargetMargin(10, margin);
      expect(grossMargin(price, 10)).toBeCloseTo(margin, 10);
    }
  });

  it("includedListenedMinutes at $19.99 / 70% margin / base costs is ~81 min", () => {
    // net 18.97 * 0.3 / 0.069523
    expect(includedListenedMinutes(19.99, 0.7, base)).toBeCloseTo(81.9, 0);
  });

  it("never returns negative included minutes (price below the Stripe fixed fee)", () => {
    expect(includedListenedMinutes(0.25, 0.7, base)).toBe(0);
  });
});

describe("persona costs", () => {
  it("median persona (300 min/mo) costs ~$21.01/mo in the base scenario", () => {
    // 342 synth-min: tts 19.764 + cloudRun 1.056 + storage 0.0033
    // + serve 0.033 + 4 refines 0.150
    const c = personaMonthlyCost(PERSONAS[1], base);
    expect(c.totalUsd).toBeCloseTo(21.01, 1);
    expect(c.ttsUsd).toBeCloseTo(19.76, 1);
  });

  it("costs are strictly increasing light < median < heavy in every scenario", () => {
    for (const sc of SCENARIOS) {
      const [l, m, h] = PERSONAS.map((p) => personaMonthlyCost(p, sc).totalUsd);
      expect(l).toBeLessThan(m);
      expect(m).toBeLessThan(h);
    }
  });

  it("TTS synthesis dominates the base-scenario cost (>85% of total)", () => {
    const c = personaMonthlyCost(PERSONAS[1], base);
    expect(c.ttsUsd / c.totalUsd).toBeGreaterThan(0.85);
  });

  it("funnel: a demo signup costs ~$3.13 base, a trial ~$10.43", () => {
    expect(funnelStageCost(FUNNEL.demoListenedMin, base)).toBeCloseTo(3.13, 1);
    expect(funnelStageCost(FUNNEL.trialListenedMin, base)).toBeCloseTo(10.43, 1);
  });
});

describe("doc sync", () => {
  it("docs/pricing-cost-model.md contains the exact generated report", () => {
    const report = renderReport();
    // Positive control: the report is substantial, so containment is meaningful.
    expect(report.length).toBeGreaterThan(2000);
    expect(report).toContain("### Unit costs per TTS scenario");
    const doc = readFileSync(
      join(__dirname, "..", "..", "docs", "pricing-cost-model.md"),
      "utf8",
    );
    expect(doc).toContain(report);
  });
});
