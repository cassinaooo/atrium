// Renders the generated tables embedded in docs/pricing-cost-model.md between
// the cost-model:begin/end markers. Deterministic output; the unit test
// asserts the doc matches, and run.mjs --write refreshes it.

import {
  CANDIDATE_PRICES,
  FRESH_CONTENT_SHARE,
  FUNNEL,
  MARGIN_TARGETS,
  PERSONAS,
  SCENARIOS,
  SYNTH_MIN_PER_LISTENED_MIN,
} from "./params";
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
  serveUsdPerListenedMin,
  storageUsdPerSynthMinMonth,
  synthUsdPerAudioMin,
} from "./model";

const usd = (v: number, dp = 2) => `$${v.toFixed(dp)}`;
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

export function renderReport(): string {
  const lines: string[] = [];
  const push = (l = "") => lines.push(l);

  push("### Unit costs per TTS scenario");
  push();
  push(
    "| Scenario | Synthesis $/audio-min | Cloud Run $/audio-min | Serve $/listened-min | Storage $/min-month | **All-in $/listened-min** |",
  );
  push("|---|---|---|---|---|---|");
  for (const sc of SCENARIOS) {
    push(
      `| ${sc.name} | ${usd(synthUsdPerAudioMin(sc), 4)} | ${usd(cloudRunUsdPerAudioMin(), 4)} | ${usd(serveUsdPerListenedMin(), 5)} | ${usd(storageUsdPerSynthMinMonth(), 5)} | **${usd(costPerListenedMin(sc), 4)}** |`,
    );
  }
  push();
  push(
    `All-in applies the synthesized-to-listened factor ${SYNTH_MIN_PER_LISTENED_MIN} x fresh-content share ${FRESH_CONTENT_SHARE}. Refine adds ${usd(refineUsdPerCall(), 3)} per call (mean-length document).`,
  );
  push();

  push("### Monthly marginal cost per persona");
  push();
  push(`| Persona (listened min/mo) | ${SCENARIOS.map((s) => s.name).join(" | ")} |`);
  push(`|---|${SCENARIOS.map(() => "---").join("|")}|`);
  for (const p of PERSONAS) {
    const cells = SCENARIOS.map((sc) => usd(personaMonthlyCost(p, sc).totalUsd));
    push(`| ${p.name} (${p.listenedMinPerMonth}) | ${cells.join(" | ")} |`);
  }
  push();

  push("### Margin at candidate prices (base scenario)");
  push();
  push(
    "Net revenue is gross price minus Stripe 2.9% + $0.30 + 0.7% Billing. Negative = the user costs more than they pay.",
  );
  push();
  push(`| Gross price | Net/mo | ${PERSONAS.map((p) => `${p.name} margin`).join(" | ")} |`);
  push(`|---|---|${PERSONAS.map(() => "---").join("|")}|`);
  const base = SCENARIOS[0];
  for (const price of CANDIDATE_PRICES) {
    const cells = PERSONAS.map((p) =>
      pct(grossMargin(price, personaMonthlyCost(p, base).totalUsd)),
    );
    push(`| ${usd(price)} | ${usd(netMonthlyRevenue(price))} | ${cells.join(" | ")} |`);
  }
  push();

  push("### Listening minutes/month each price sustains");
  push();
  push("Minutes of monthly listening a subscription can fund at a given gross-margin target.");
  push();
  for (const sc of SCENARIOS) {
    push(`**${sc.name}** (${usd(costPerListenedMin(sc), 4)}/listened-min)`);
    push();
    push(`| Gross price | ${MARGIN_TARGETS.map((m) => `at ${pct(m)} margin`).join(" | ")} |`);
    push(`|---|${MARGIN_TARGETS.map(() => "---").join("|")}|`);
    for (const price of CANDIDATE_PRICES) {
      const cells = MARGIN_TARGETS.map((m) =>
        `${Math.floor(includedListenedMinutes(price, m, sc))} min`,
      );
      push(`| ${usd(price)} | ${cells.join(" | ")} |`);
    }
    push();
  }

  push("### Acquisition funnel cost (one-off, per signup)");
  push();
  push(
    `Demo assumes ${FUNNEL.demoListenedMin} listened minutes before conversion/expiry; trial assumes ${FUNNEL.trialListenedMin} minutes over 2 weeks.`,
  );
  push();
  push(`| Stage | ${SCENARIOS.map((s) => s.name).join(" | ")} |`);
  push(`|---|${SCENARIOS.map(() => "---").join("|")}|`);
  push(
    `| demo | ${SCENARIOS.map((sc) => usd(funnelStageCost(FUNNEL.demoListenedMin, sc))).join(" | ")} |`,
  );
  push(
    `| trial | ${SCENARIOS.map((sc) => usd(funnelStageCost(FUNNEL.trialListenedMin, sc))).join(" | ")} |`,
  );
  push();

  push("### Price needed per persona (base scenario)");
  push();
  push(`| Persona | Monthly cost | ${MARGIN_TARGETS.map((m) => `price at ${pct(m)} margin`).join(" | ")} |`);
  push(`|---|---|${MARGIN_TARGETS.map(() => "---").join("|")}|`);
  for (const p of PERSONAS) {
    const cost = personaMonthlyCost(p, base).totalUsd;
    const cells = MARGIN_TARGETS.map((m) => usd(priceForTargetMargin(cost, m)));
    push(`| ${p.name} | ${usd(cost)} | ${cells.join(" | ")} |`);
  }
  push();

  return lines.join("\n");
}
