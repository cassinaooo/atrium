// Renders the generated tables embedded in docs/capacity-estimate.md between the
// capacity-model:begin/end markers. Deterministic; the unit test asserts the doc
// matches, and run.mjs --write refreshes it.

import { ALIGNER, DEMAND, JOURNEY } from "./params";
import {
  alignBoundActiveSecPerAudioMin,
  concurrentListenerBand,
  demandAudioMinPerListenerMin,
  fleetAudioMinPerMin,
  instanceAudioMinPerMin,
  personaRows,
  serialActiveSecPerAudioMin,
} from "./model";

const n = (v: number, dp = 1) => v.toFixed(dp);
const int = (v: number) => Math.round(v).toLocaleString("en-US");

export function renderReport(): string {
  const lines: string[] = [];
  const push = (l = "") => lines.push(l);

  const band = concurrentListenerBand();

  push("### Aligner throughput (the first bottleneck)");
  push();
  push("| Quantity | Value | Basis |");
  push("|---|---|---|");
  push(
    `| Fleet capacity | ${ALIGNER.maxInstances.value} instances × ${ALIGNER.concurrency.value} concurrency = ${ALIGNER.maxInstances.value * ALIGNER.concurrency.value} in-flight paragraphs | live config |`,
  );
  push(
    `| Serial occupancy | ${n(serialActiveSecPerAudioMin(), 1)} s/audio-min | 60/${ALIGNER.synthRealtimeFactor.value} synth + 60/${ALIGNER.alignRtf.value} align |`,
  );
  push(
    `| Align-bound occupancy | ${n(alignBoundActiveSecPerAudioMin(), 1)} s/audio-min | 60/${ALIGNER.alignRtf.value} (synth I/O hidden by concurrency) |`,
  );
  push(
    `| Per-instance throughput | ${n(instanceAudioMinPerMin(0), 2)}–${n(instanceAudioMinPerMin(1), 2)} audio-min/min | serial → align-bound |`,
  );
  push(
    `| **Fleet throughput** | **${n(fleetAudioMinPerMin(0), 1)}–${n(fleetAudioMinPerMin(1), 1)} audio-min/min** | × ${ALIGNER.maxInstances.value} instances |`,
  );
  push(
    `| Demand per listener | ${n(demandAudioMinPerListenerMin(), 2)} audio-min/min | ${DEMAND.synthMinPerListenedMin.value} synth/listened × ${DEMAND.freshContentShare.value} fresh |`,
  );
  push(
    `| **Concurrent cold listeners** | **${n(band.low, 1)} (conservative) – ${n(band.high, 1)} (optimistic)** | fleet ÷ demand |`,
  );
  push();
  push(
    `Headline: the aligner sustains **~${Math.round(band.low)}–${Math.round(band.high)} concurrent cold (fresh-content) listeners** before it saturates. ` +
      "Past that it is a SOFT limit — synth spills to the Vercel→Vertex fallback (audio still plays; live alignment degrades to the estimate).",
  );
  push();

  push("### Mapped to the customer journey");
  push();
  push(
    `Only audio-enabled users (demo / trial / full) load the aligner; free-tier users have TTS disabled and add ~zero demand. ` +
      `Assumes a ${JOURNEY.peakToAverage.value}× peak-to-average concurrency factor and a ${JOURNEY.engagedShareOfSignups.value * 100}% engaged-share-of-signups (both assumed — see §Assumptions).`,
  );
  push();
  push(
    "| Persona | Listen min/day | Peak concurrent / user | Active (audio-enabled) users | Illustrative total signups |",
  );
  push("|---|---|---|---|---|");
  for (const r of personaRows()) {
    push(
      `| ${r.persona} | ${r.listenedMinPerDay} | ${r.peakConcurrentPerUser.toFixed(4)} | ${int(r.activeUsersLow)}–${int(r.activeUsersHigh)} | ${int(r.signupsLow)}–${int(r.signupsHigh)} |`,
    );
  }
  push();

  return lines.join("\n");
}
