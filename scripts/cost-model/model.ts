// Pure cost/margin math. No I/O, no dates — deterministic so the doc-sync
// test can assert the rendered tables byte-for-byte.

import {
  FRESH_CONTENT_SHARE,
  PERSONAS,
  SCENARIOS,
  SYNTH_MIN_PER_LISTENED_MIN,
  SYSTEM,
  VENDOR,
  type Persona,
  type TtsScenario,
} from "./params";

/** USD to synthesize one minute of audio (Gemini audio-out + text-in tokens). */
export function synthUsdPerAudioMin(scenario: TtsScenario): number {
  const audioOut =
    (scenario.audioTokensPerSec * 60 * scenario.audioOutUsdPerMTok) / 1e6;
  const textIn =
    (SYSTEM.ttsTextTokensPerAudioMin.value * VENDOR.ttsTextInUsdPerMTok.value) / 1e6;
  return audioOut + textIn;
}

/** USD of Cloud Run compute (co-located synth + forced alignment) per audio minute. */
export function cloudRunUsdPerAudioMin(): number {
  const usdPerActiveSec =
    SYSTEM.alignerVcpu.value * VENDOR.cloudRunUsdPerVcpuSec.value +
    SYSTEM.alignerGib.value * VENDOR.cloudRunUsdPerGibSec.value;
  const activeSecPerAudioMin =
    60 / SYSTEM.synthRealtimeFactor.value + 60 / SYSTEM.alignRtf.value;
  return usdPerActiveSec * activeSecPerAudioMin;
}

/** MB of AAC audio per audio minute. */
export function audioMbPerMin(): number {
  return (SYSTEM.aacKbps.value * 60) / 8 / 1024;
}

/** USD of egress+transfer to serve one listened minute (Supabase -> Vercel -> client). */
export function serveUsdPerListenedMin(): number {
  const gb = audioMbPerMin() / 1024;
  return (
    gb * (VENDOR.supabaseEgressUsdPerGb.value + VENDOR.vercelFastDataUsdPerGb.value)
  );
}

/** USD/month of storage for one synthesized minute kept in the cache. */
export function storageUsdPerSynthMinMonth(): number {
  return (audioMbPerMin() / 1024) * VENDOR.supabaseStorageUsdPerGbMonth.value;
}

/** All-in marginal USD per listened minute under a TTS scenario. */
export function costPerListenedMin(scenario: TtsScenario): number {
  const synthMin = SYNTH_MIN_PER_LISTENED_MIN * FRESH_CONTENT_SHARE;
  return (
    synthMin * (synthUsdPerAudioMin(scenario) + cloudRunUsdPerAudioMin() + storageUsdPerSynthMinMonth()) +
    serveUsdPerListenedMin()
  );
}

/** USD per refine-with-LLM call (mean-length document in and out). */
export function refineUsdPerCall(): number {
  const tokens = SYSTEM.meanSnippetChars.value * SYSTEM.tokensPerChar.value;
  return (
    (tokens * VENDOR.refineInUsdPerMTok.value) / 1e6 +
    (tokens * VENDOR.refineOutUsdPerMTok.value) / 1e6
  );
}

export interface PersonaCost {
  persona: Persona;
  scenario: TtsScenario;
  ttsUsd: number;
  cloudRunUsd: number;
  serveUsd: number;
  storageUsd: number;
  refineUsd: number;
  totalUsd: number;
}

/** Monthly marginal cost breakdown for a persona under a scenario. */
export function personaMonthlyCost(persona: Persona, scenario: TtsScenario): PersonaCost {
  const synthMin =
    persona.listenedMinPerMonth * SYNTH_MIN_PER_LISTENED_MIN * FRESH_CONTENT_SHARE;
  const ttsUsd = synthMin * synthUsdPerAudioMin(scenario);
  const cloudRunUsd = synthMin * cloudRunUsdPerAudioMin();
  const storageUsd = synthMin * storageUsdPerSynthMinMonth();
  const serveUsd = persona.listenedMinPerMonth * serveUsdPerListenedMin();
  const refineUsd = persona.refinesPerMonth * refineUsdPerCall();
  return {
    persona,
    scenario,
    ttsUsd,
    cloudRunUsd,
    serveUsd,
    storageUsd,
    refineUsd,
    totalUsd: ttsUsd + cloudRunUsd + serveUsd + storageUsd + refineUsd,
  };
}

/** Monthly revenue net of Stripe processing + Billing fees. */
export function netMonthlyRevenue(grossPriceUsd: number): number {
  return (
    grossPriceUsd * (1 - VENDOR.stripePct.value - VENDOR.stripeBillingPct.value) -
    VENDOR.stripeFixedUsd.value
  );
}

/** Gross margin (on net revenue) serving a given monthly cost at a price. */
export function grossMargin(grossPriceUsd: number, monthlyCostUsd: number): number {
  const net = netMonthlyRevenue(grossPriceUsd);
  return (net - monthlyCostUsd) / net;
}

/** Gross price needed to serve a monthly cost at a target gross margin. */
export function priceForTargetMargin(monthlyCostUsd: number, targetMargin: number): number {
  const netNeeded = monthlyCostUsd / (1 - targetMargin);
  return (
    (netNeeded + VENDOR.stripeFixedUsd.value) /
    (1 - VENDOR.stripePct.value - VENDOR.stripeBillingPct.value)
  );
}

/** Listened minutes/month a price sustains at a target margin (refines excluded). */
export function includedListenedMinutes(
  grossPriceUsd: number,
  targetMargin: number,
  scenario: TtsScenario,
): number {
  const budget = netMonthlyRevenue(grossPriceUsd) * (1 - targetMargin);
  return Math.max(0, budget / costPerListenedMin(scenario));
}

/** One-off cost of a funnel stage (demo signup / 2-week trial) under a scenario. */
export function funnelStageCost(listenedMin: number, scenario: TtsScenario): number {
  return listenedMin * costPerListenedMin(scenario);
}

export const ALL_SCENARIOS = SCENARIOS;
export const ALL_PERSONAS = PERSONAS;
