// Capacity model — every input as a named, sourced parameter.
// Flex a number here, then `node scripts/capacity-model/run.mjs --write` to
// regenerate the tables in docs/capacity-estimate.md (a unit test guards the sync).
//
// Companion to scripts/cost-model/ (docs/pricing-cost-model.md): that model asks
// "what does a listening minute COST"; this one asks "how many concurrent
// listeners can the current autoscaling config SERVE before a component saturates".
// The two share the same measured system facts (synth 3.5x RT, align RTF 5,
// SYNTH_MIN_PER_LISTENED_MIN, FRESH_CONTENT_SHARE) — imported here where possible.

export interface Sourced {
  value: number;
  unit: string;
  /** file:line, command, vendor URL, or "measured: <how>" / "assumed: <why>". */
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
// Aligner Cloud Run — the serving component that synthesizes + aligns cold
// per-paragraph audio in prod (src/app/api/snippets/[id]/tts/route.ts:149 →
// relaySynthFmp4 → aligner /synth). This is the first component to saturate.
// ---------------------------------------------------------------------------

export const ALIGNER = {
  maxInstances: s(
    50,
    "instances",
    "terraform/aligner.tf:137 (raised 5→50 in PR #252, merged)",
    "2026-07-20",
    "was 5 at first analysis; #252 lifted the fleet ~10x",
  ),
  concurrency: s(
    4,
    "requests per instance",
    "live: containerConcurrency + terraform/aligner.tf:127",
    "2026-07-20",
    "one in-flight request = one paragraph synth+align",
  ),
  minInstances: s(
    0,
    "instances",
    "live: minScale + terraform/aligner.tf:136",
    "2026-07-20",
    "scale-to-zero: no idle cost, but first cold play eats a ~20s boot",
  ),
  vcpu: s(4, "vCPU", "live + terraform/aligner.tf:145", "2026-07-20"),
  /** Synthesis streaming speed: audio seconds produced per wall second. Mostly
   * Gemini-stream I/O wait (CPU throttled), which concurrency=4 is designed to
   * hide behind another request's alignment CPU. UPDATED: prod switched to the
   * SLOWER gemini-2.5-pro-tts (PR #253) — measured buffered RTF ~1.1x vs flash
   * ~1.85x, so streaming ≈ 3.5 × (1.1/1.85) ≈ 2.0x (was 3.5x for flash). The 2
   * accounts pinned to 3.1-flash are faster but negligible in aggregate. */
  synthRealtimeFactor: s(
    2.0,
    "x realtime",
    "measured 2026-07-20: gemini-2.5-pro-tts buffered ~1.1x RT (10 probes) → ~2.0x streaming; prod default since PR #253",
    "2026-07-20",
  ),
  /** Alignment real-time factor at full 4-vCPU utilization: audio seconds
   * aligned per compute second. This is the CPU-bound work that caps aggregate
   * per-instance throughput. */
  alignRtf: s(
    5,
    "x realtime",
    "scripts/cost-model/params.ts SYSTEM.alignRtf (terraform aligner.tf comment + FEASIBILITY_REPORT)",
    "2026-07-17",
  ),
  /** Overlap efficiency of concurrency=4: how much of the synth I/O-wait is
   * hidden behind concurrent alignment CPU. 0 = fully serial (throughput =
   * 60/29.1s per instance); 1 = fully overlapped (throughput = align-bound RTF5
   * = 60/12s per instance). The conc=4 + ALIGNER_THREADS=2 config exists to push
   * toward 1 (aligner.tf:114-127), but contention/encode keep it short of ideal.
   * ASSUMED band; the headline uses the conservative end. */
  overlapEfficiencyLow: s(
    0,
    "fraction",
    "assumed: worst case = the cost model's serial 29.1s/audio-min occupancy",
    "2026-07-20",
  ),
  overlapEfficiencyHigh: s(
    1,
    "fraction",
    "assumed: best case = align-bound RTF5 (synth I/O fully hidden by concurrency=4)",
    "2026-07-20",
  ),
} as const;

// ---------------------------------------------------------------------------
// Per-listener demand (shared with the cost model)
// ---------------------------------------------------------------------------

export const DEMAND = {
  /** Synthesized audio minutes per wall-clock listened minute (playback speed +
   * warm-ahead waste, minus re-listens). scripts/cost-model/params.ts. */
  synthMinPerListenedMin: s(
    1.2,
    "synth-min per listened-min",
    "scripts/cost-model/params.ts SYNTH_MIN_PER_LISTENED_MIN",
    "2026-07-17",
    "softest parameter; no telemetry yet",
  ),
  /** Fraction of listened minutes that are FRESH (first-ever synthesis → hit the
   * aligner). Re-listens serve free from the content-addressed cache. */
  freshContentShare: s(
    0.95,
    "fraction",
    "scripts/cost-model/params.ts FRESH_CONTENT_SHARE",
    "2026-07-17",
  ),
} as const;

// ---------------------------------------------------------------------------
// Journey mapping: concurrent listeners -> engaged users -> signups
// ---------------------------------------------------------------------------

export interface Persona {
  name: string;
  /** Wall-clock listening minutes per DAY for an active (audio-enabled) user. */
  listenedMinPerDay: number;
  /** Source anchor. */
  anchor: string;
}

/** Same personas as the pricing model (monthly / 30). Only demo/trial/full
 * (audio-enabled) users generate aligner load; free-tier users have TTS disabled
 * (docs/customer-journey.md) so they add ~zero synth demand. */
export const PERSONAS: Persona[] = [
  { name: "light", listenedMinPerDay: 3, anchor: "90 min/mo (pricing light persona)" },
  { name: "median", listenedMinPerDay: 10, anchor: "300 min/mo (pricing median persona)" },
  { name: "heavy", listenedMinPerDay: 50, anchor: "1500 min/mo (pricing heavy persona)" },
];

export const JOURNEY = {
  /** Peak-minute simultaneous listeners ÷ 24h-average. Consumer audio bunches in
   * commute/evening windows. ASSUMED. */
  peakToAverage: s(
    4,
    "x average",
    "assumed: typical consumer-audio diurnal peaking (3-5x)",
    "2026-07-20",
  ),
  minutesPerDay: s(1440, "minutes", "24 * 60", "2026-07-20"),
  /** Illustrative signup→actively-listening-engaged conversion. Most signups are
   * cold/interested/free and never load the aligner; this maps the engaged
   * (audio-using) base back to a total signup count. ASSUMED, wide error bar. */
  engagedShareOfSignups: s(
    0.4,
    "fraction",
    "assumed: illustrative funnel ratio (engaged/paying ÷ total signups)",
    "2026-07-20",
  ),
} as const;

// ---------------------------------------------------------------------------
// Downstream components — checked for co-binding, none bind before the aligner
// at this scale. Values that could not be read live are flagged assumed.
// ---------------------------------------------------------------------------

export const DOWNSTREAM = {
  /** Vertex generateContent quota for the TTS preview model in us-central1.
   * COULD NOT READ LIVE (claude-vps SA lacks serviceusage.quotas.get, verified
   * 2026-07-20). BOTH the aligner /synth AND the Vercel fallback share this one
   * project quota. If the preview default is ~10 RPM this CO-BINDS with the
   * aligner; paid quotas (100-1000+ RPM) clear it. The single most important
   * unverified number in this analysis. */
  vertexTtsRpmAssumed: s(
    -1,
    "requests per minute",
    "UNKNOWN: permission denied reading aiplatform quota; must be verified with Google/console",
    "2026-07-20",
    "-1 = unread sentinel; see doc §Vertex",
  ),
  /** node-pg pool size per Vercel serverless instance (multiplexed by the
   * Supavisor transaction pooler to far fewer direct Postgres connections). */
  pgPoolMaxPerInstance: s(
    10,
    "connections",
    "src/lib/pg.ts:61 (PG_POOL_MAX default)",
    "2026-07-20",
  ),
} as const;
