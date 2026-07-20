// Cost-per-user model — every input as a named, sourced parameter.
// Flex a number here, then `node scripts/cost-model/run.mjs --write` to regenerate
// the tables in docs/pricing-cost-model.md (a unit test guards doc/code sync).

export interface Sourced {
  value: number;
  unit: string;
  /** URL of the vendor page / research source, or "measured: <how>". */
  source: string;
  /** ISO date the value was retrieved/measured. */
  retrieved: string;
  note?: string;
}

const s = (
  value: number,
  unit: string,
  source: string,
  retrieved: string,
  note?: string,
): Sourced => ({ value, unit, source, retrieved, note });

// ---------------------------------------------------------------------------
// Vendor unit prices
// ---------------------------------------------------------------------------

export const VENDOR = {
  /** Gemini 3.1 Flash TTS preview — audio OUTPUT tokens. Vertex publishes no
   * TTS SKU; the Gemini API price is the anchor (billing observed consistent). */
  ttsAudioOutUsdPerMTok: s(
    20,
    "USD per 1M audio output tokens",
    "https://ai.google.dev/gemini-api/docs/pricing",
    "2026-07-17",
    "gemini-3.1-flash-tts-preview; same page lists gemini-2.5-flash-preview-tts at $10/1M",
  ),
  /** The cheaper previous-gen TTS model — the "model switch" scenario. */
  ttsAltAudioOutUsdPerMTok: s(
    10,
    "USD per 1M audio output tokens",
    "https://ai.google.dev/gemini-api/docs/pricing",
    "2026-07-17",
    "gemini-2.5-flash-preview-tts",
  ),
  ttsTextInUsdPerMTok: s(
    1,
    "USD per 1M text input tokens",
    "https://ai.google.dev/gemini-api/docs/pricing",
    "2026-07-17",
  ),
  /** Refine feature model (gemini-2.5-flash text). */
  refineInUsdPerMTok: s(
    0.3,
    "USD per 1M input tokens",
    "https://cloud.google.com/vertex-ai/generative-ai/pricing",
    "2026-07-17",
  ),
  refineOutUsdPerMTok: s(
    2.5,
    "USD per 1M output tokens",
    "https://cloud.google.com/vertex-ai/generative-ai/pricing",
    "2026-07-17",
  ),
  cloudRunUsdPerVcpuSec: s(
    0.000024,
    "USD per vCPU-second",
    "https://cloud.google.com/run/pricing",
    "2026-07-17",
    "us-central1 Tier 1, request-based billing; page truncates on programmatic fetch - value cross-confirmed via secondary sources citing it (long-stable rate)",
  ),
  cloudRunUsdPerGibSec: s(
    0.0000025,
    "USD per GiB-second",
    "https://cloud.google.com/run/pricing",
    "2026-07-17",
  ),
  supabaseStorageUsdPerGbMonth: s(
    0.0213,
    "USD per GB-month",
    "https://supabase.com/pricing",
    "2026-07-17",
    "Pro-plan overage beyond 100 GB included",
  ),
  supabaseEgressUsdPerGb: s(
    0.09,
    "USD per GB",
    "https://supabase.com/pricing",
    "2026-07-17",
    "beyond 250 GB included",
  ),
  vercelFastDataUsdPerGb: s(
    0.15,
    "USD per GB",
    "https://vercel.com/pricing",
    "2026-07-17",
    "Fast Data Transfer beyond 1 TB included",
  ),
  stripePct: s(
    0.029,
    "fraction of gross",
    "https://stripe.com/pricing",
    "2026-07-17",
    "US domestic cards",
  ),
  stripeFixedUsd: s(0.3, "USD per transaction", "https://stripe.com/pricing", "2026-07-17"),
  stripeBillingPct: s(
    0.007,
    "fraction of gross",
    "https://stripe.com/pricing",
    "2026-07-17",
    "Stripe Billing pay-as-you-go (recurring)",
  ),
} as const;

// ---------------------------------------------------------------------------
// Measured system facts (this codebase / this prod project)
// ---------------------------------------------------------------------------

export const SYSTEM = {
  /** Billed audio-output tokens per second of generated audio, measured via
   * usageMetadata on 5 live probes against our prod Vertex project:
   * 51.8, 50.1, 45.7, 46.6 tok/s + one unexplained outlier at exactly 25.0.
   * Third-party consensus says 25; our own billing basis says ~48. */
  ttsAudioTokensPerSecEmpirical: s(
    48,
    "audio tokens per second",
    "measured: usageMetadata of live gemini-3.1-flash-tts-preview calls, project reader-app-496702",
    "2026-07-17",
    "median of 4 consistent probes; one probe returned exactly 25.0",
  ),
  ttsAudioTokensPerSecCited: s(
    25,
    "audio tokens per second",
    "https://openrouter.ai/google/gemini-3.1-flash-tts-preview (third-party; no official Google page)",
    "2026-07-17",
  ),
  /** Text prompt tokens consumed per minute of audio (~150 wpm speech). */
  ttsTextTokensPerAudioMin: s(
    190,
    "text tokens per audio minute",
    "measured: 201 prompt tokens -> 64s audio on live probe",
    "2026-07-17",
  ),
  aacKbps: s(
    64,
    "kbit per second",
    "src/lib/fmp4.ts TTS_AAC_BITRATE",
    "2026-07-17",
    "0.48 MB per audio minute",
  ),
  alignerVcpu: s(4, "vCPU", "terraform/aligner.tf", "2026-07-17"),
  alignerGib: s(4, "GiB", "terraform/aligner.tf", "2026-07-17"),
  /** Alignment real-time factor: audio seconds aligned per compute second. */
  alignRtf: s(5, "x realtime", "terraform/aligner.tf comment + FEASIBILITY_REPORT", "2026-07-17"),
  /** Synthesis streaming speed: audio seconds generated per wall second. */
  synthRealtimeFactor: s(
    3.5,
    "x realtime",
    "measured: streaming synthesis benchmark (memory: vertex-tts, PR #45)",
    "2026-07-17",
  ),
  /** Mean saved-document length (prod, 88 snippets). Median is 17.5k. */
  meanSnippetChars: s(
    53688,
    "characters",
    "measured: prod DB aggregate query",
    "2026-07-17",
  ),
  tokensPerChar: s(0.25, "tokens per character", "rule of thumb (~4 chars/token)", "2026-07-17"),
} as const;

// ---------------------------------------------------------------------------
// Usage assumptions (the knobs the owner will most want to flex)
// ---------------------------------------------------------------------------

export interface Persona {
  name: string;
  /** Wall-clock listening minutes per month. */
  listenedMinPerMonth: number;
  /** Refine-with-LLM invocations per month. */
  refinesPerMonth: number;
  /** Anchor for the listening number (see docs/pricing-cost-model.md §benchmarks). */
  anchor: string;
}

/** Personas anchored on Edison Research podcast-listening distributions with a
 * 25–45% "capture fraction" for a single-purpose TTS reader (see the doc). */
export const PERSONAS: Persona[] = [
  {
    name: "light",
    listenedMinPerMonth: 90,
    refinesPerMonth: 1,
    anchor:
      "bottom ~38% of weekly podcast listeners (<3h/wk, Edison Podcast Consumer 2024) x ~25% capture",
  },
  {
    name: "median",
    listenedMinPerMonth: 300,
    refinesPerMonth: 4,
    anchor:
      "median weekly podcast listener ~3.5-4h/wk (Edison 2024, interpolated) x ~30% capture",
  },
  {
    name: "heavy",
    listenedMinPerMonth: 1500,
    refinesPerMonth: 12,
    anchor:
      "Edison Super Listeners 11.2h/wk (2021) / daily podcast consumers ~1h52m/day (2026) x ~45% capture",
  },
];

/** Synthesized audio minutes per wall-clock listened minute. >1 because of
 * playback speed (1x-3x consumes audio faster than wall time) and warm-ahead
 * prefetch of clips never played; re-listens (cache hits) pull it back down.
 * Judgment call — no telemetry for it yet. */
export const SYNTH_MIN_PER_LISTENED_MIN = 1.2;

/** Fraction of a user's listened minutes that are FRESH content (first-ever
 * synthesis). Personal saved articles are effectively all unique. */
export const FRESH_CONTENT_SHARE = 0.95;

/** Candidate monthly gross price points (USD). $3.99 is the existing prod
 * Stripe price (price_1TtJceHfMKa6jBxIDi98wQJX, read live 2026-07-17). */
export const CANDIDATE_PRICES = [3.99, 7.99, 9.99, 11.99, 14.99, 19.99];

/** Pre-paying funnel usage (demo = all features until 24h after first 2-min
 * engagement; trial = 2 weeks full access after card-add). Assumptions. */
export const FUNNEL = {
  /** Listened minutes across a typical demo period. */
  demoListenedMin: 45,
  /** Listened minutes across a 2-week trial (~half of median monthly usage). */
  trialListenedMin: 150,
};

/** Gross-margin postures to tabulate (0.7 = owner-confirmed target). */
export const MARGIN_TARGETS = [0.7, 0.5, 0];

// ---------------------------------------------------------------------------
// Fixed monthly platform costs (not per-user; shown separately)
// ---------------------------------------------------------------------------

export const FIXED_MONTHLY = {
  vercelPro: s(20, "USD/month", "https://vercel.com/pricing", "2026-07-17", "1 seat"),
  supabasePro: s(
    25,
    "USD/month",
    "https://supabase.com/pricing",
    "2026-07-17",
    "org is on FREE today but storage already exceeds the 1 GB free cap - Pro imminent",
  ),
  sentryTeam: s(
    26,
    "USD/month",
    "https://sentry.io/pricing/",
    "2026-07-17",
    "if/when upgraded from the free Developer plan",
  ),
  posthog: s(0, "USD/month", "https://posthog.com/pricing", "2026-07-17", "first 1M events free"),
} as const;

// ---------------------------------------------------------------------------
// TTS pricing scenarios
// ---------------------------------------------------------------------------

export interface TtsScenario {
  name: string;
  audioTokensPerSec: number;
  audioOutUsdPerMTok: number;
}

export const SCENARIOS: TtsScenario[] = [
  {
    name: "base (current model, empirical 48 tok/s)",
    audioTokensPerSec: SYSTEM.ttsAudioTokensPerSecEmpirical.value,
    audioOutUsdPerMTok: VENDOR.ttsAudioOutUsdPerMTok.value,
  },
  {
    name: "optimistic rate (current model, cited 25 tok/s)",
    audioTokensPerSec: SYSTEM.ttsAudioTokensPerSecCited.value,
    audioOutUsdPerMTok: VENDOR.ttsAudioOutUsdPerMTok.value,
  },
  {
    name: "model switch (2.5-flash-tts $10/M, empirical 48 tok/s)",
    audioTokensPerSec: SYSTEM.ttsAudioTokensPerSecEmpirical.value,
    audioOutUsdPerMTok: VENDOR.ttsAltAudioOutUsdPerMTok.value,
  },
  {
    name: "switch + optimistic (2.5-flash-tts $10/M, 25 tok/s)",
    audioTokensPerSec: SYSTEM.ttsAudioTokensPerSecCited.value,
    audioOutUsdPerMTok: VENDOR.ttsAltAudioOutUsdPerMTok.value,
  },
];
