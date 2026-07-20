# Capacity estimate — max users on the current autoscaling config

Status: desk analysis, 2026-07-20 (branch `analysis/capacity-estimate`). Read-only:
no load test, no config change. Builds on [`docs/pricing-cost-model.md`](./pricing-cost-model.md)
(per-user listening + synth cost) and [`docs/customer-journey.md`](./customer-journey.md)
(segment vocabulary).

**Reproducible:** every input is a named, sourced parameter in
[`scripts/capacity-model/params.ts`](../scripts/capacity-model/params.ts); the math is
pure functions in [`model.ts`](../scripts/capacity-model/model.ts). Regenerate the tables
below with `node scripts/capacity-model/run.mjs --write`. A unit test
(`tests/unit/capacity-model.test.ts`) fails CI if the tables drift from the code.

## TL;DR

- **The current config supports ~9–22 concurrent cold listeners; the first
  bottleneck is the aligner Cloud Run service (`max_instances = 5 × concurrency 4`).**
  Conservatively **~9**, optimistically **~22**, depending on how well
  `concurrency = 4` hides Gemini-synth I/O behind alignment CPU.
- In journey terms that is roughly **~325–790 actively-listening (demo/trial/full)
  users at the median persona** (≈ **~800–2,000 total signups** at an assumed 40%
  engaged-share), because listening is spread across the day. Lighter personas
  support several thousand; a heavy-listener base saturates at ~65–160.
- **It is a _soft_ limit.** Past it, `relaySynthFmp4` gets a Cloud Run 429 / queue,
  returns `null`, and synthesis **spills to the Vercel→Vertex fallback**
  (`route.ts:180`) — audio still plays; only the live forced-alignment upgrade
  degrades to the char-weight estimate.
- **The one hard ceiling I could not measure is the Vertex TTS quota** (RPM/TPM for
  `gemini-3.1-flash-tts-preview` in us-central1). The read is permission-denied for
  the analysis SA. Both the aligner _and_ the Vercel fallback draw on that single
  project quota, so if the preview default is low (~10 RPM) it **co-binds with the
  aligner** and becomes the true audio ceiling. Verify before scaling. See §Vertex.
- Cheapest fix: **raise `max_instance_count` 5 → 20** (one line; scale-to-zero keeps
  idle cost at $0), paired with a **Vertex quota-increase request**. See
  §Recommendations.

## Why the aligner is in the audio path

In prod, cold **per-paragraph streaming playback synthesizes _through_ the aligner**,
not through Vercel. `src/app/api/snippets/[id]/tts/route.ts:149` routes a cache-miss,
per-paragraph, MSE/MMS request to `relaySynthFmp4` → the aligner's `/synth`, which
**synthesizes (Vertex) + forced-aligns + AAC-encodes** in one process and streams fMP4
back. This is the dominant playback path (per-paragraph reading view on any modern
Android/iOS 17.1+ device). Vercel→Vertex direct synth (`synthesizeSpeech`,
`streamSpeechFmp4`) handles only: cache hits' absence (whole-snippet), native/iOS<17.1
`?buffered=1`, and **the fallback when the relay declines** (`route.ts:172-178`). So the
aligner's `5 × 4` capacity gates cold-content throughput, with graceful spillover.

## Component inventory & ceilings

| Component | Configured limit (source) | Concurrent-listener ceiling | Binds? |
|---|---|---|---|
| **Aligner Cloud Run** | 5 instances × 4 concurrency, 4 vCPU/4 GiB, scale-to-zero — live `gcloud run describe` + `terraform/aligner.tf:127,137,145` | **~9–22** | **FIRST (soft)** |
| **Vertex TTS quota** | RPM/TPM for `gemini-3.1-flash-tts-preview` @ us-central1 — **UNREADABLE** (SA lacks `serviceusage.quotas.get`, 2026-07-20) | **unknown; possibly ~5–co-binding if preview default ~10 RPM** | **potential hard ceiling** |
| **Supabase (Postgres + Storage)** | Supavisor transaction pooler; `pg` pool `max = 10`/Vercel instance (`pg.ts:61`); free→Pro tier | thousands (query rate is per-action, not per-audio-second; pooler multiplexes) | no |
| **Vercel functions** | Pro plan (`maxDuration = 300`, `route.ts:21`); high default function concurrency | thousands (serving is cheap; fallback synth adds ~17 s function-seconds each) | no |
| **PostHog** | 1M events/mo free (`params.ts` fixed costs) | thousands of users before 1M events/mo | no |
| **Sentry** | sampled errors + structured logs | not a throughput limit | no |

The aligner saturates one to two orders of magnitude before any of the stateful/plan
limits, so it — with the Vertex quota as its shared upstream — sets the ceiling.

## The math

Per-request occupancy comes straight from the pricing model's Cloud-Run basis
(`scripts/cost-model/model.ts`): synth streams at **3.5× realtime** and alignment runs
at **RTF 5**, so one audio-minute occupies an instance for `60/3.5 + 60/5 = 29.1 s`
_serially_. `concurrency = 4` (+ `ALIGNER_THREADS = 2`) exists specifically to overlap
the synth I/O-wait of one request with the alignment CPU of another
(`aligner.tf:114-127`), pushing per-instance throughput up toward the **align-bound**
floor of `60/5 = 12 s`/audio-min. The true rate sits between those ends; the band below
brackets it (`η = 0` serial → `η = 1` fully overlapped).

Per continuously-listening user, demand = `SYNTH_MIN_PER_LISTENED_MIN × FRESH_CONTENT_SHARE
= 1.2 × 0.95 = 1.14` audio-min of synth per wall-minute of listening (re-listens hit the
content-addressed cache for free). Concurrent listeners = fleet throughput ÷ that demand.

Three independent methods agree on the band: (1) this throughput model → ~9–22; (2) the
raw slot count `5 × 4 = 20` in-flight paragraphs ÷ ~1.3–2 slots a steady cold listener
keeps busy (warm-ahead of 3 clips + consumption rate) → ~10–15; (3) the cost model's
$0.0031/audio-min occupancy inverted → ~9. The conservative **~9** is the number the
config _guarantees_; **~22** needs the concurrency overlap to work as designed.

<!-- capacity-model:begin (generated by scripts/capacity-model/run.mjs - do not edit by hand) -->

### Aligner throughput (the first bottleneck)

| Quantity | Value | Basis |
|---|---|---|
| Fleet capacity | 5 instances × 4 concurrency = 20 in-flight paragraphs | live config |
| Serial occupancy | 29.1 s/audio-min | 60/3.5 synth + 60/5 align |
| Align-bound occupancy | 12.0 s/audio-min | 60/5 (synth I/O hidden by concurrency) |
| Per-instance throughput | 2.06–5.00 audio-min/min | serial → align-bound |
| **Fleet throughput** | **10.3–25.0 audio-min/min** | × 5 instances |
| Demand per listener | 1.14 audio-min/min | 1.2 synth/listened × 0.95 fresh |
| **Concurrent cold listeners** | **9.0 (conservative) – 21.9 (optimistic)** | fleet ÷ demand |

Headline: the aligner sustains **~9–22 concurrent cold (fresh-content) listeners** before it saturates. Past that it is a SOFT limit — synth spills to the Vercel→Vertex fallback (audio still plays; live alignment degrades to the estimate).

### Mapped to the customer journey

Only audio-enabled users (demo / trial / full) load the aligner; free-tier users have TTS disabled and add ~zero demand. Assumes a 4× peak-to-average concurrency factor and a 40% engaged-share-of-signups (both assumed — see §Assumptions).

| Persona | Listen min/day | Peak concurrent / user | Active (audio-enabled) users | Illustrative total signups |
|---|---|---|---|---|
| light | 3 | 0.0083 | 1,084–2,632 | 2,709–6,579 |
| median | 10 | 0.0278 | 325–789 | 813–1,974 |
| heavy | 50 | 0.1389 | 65–158 | 163–395 |

<!-- capacity-model:end -->

## Vertex TTS quota — the unmeasured hard ceiling

The analysis SA (`claude-vps@`) is **permission-denied** on `serviceusage.quotas.get` for
`aiplatform.googleapis.com` (verified 2026-07-20), so the live RPM/TPM for the TTS
preview model could not be read. This matters because:

- Both synth paths — the aligner `/synth` **and** the Vercel fallback — call the **same**
  Vertex project (`reader-app-496702`) / model (`gemini-3.1-flash-tts-preview`) /
  region (us-central1). They share one quota.
- Preview Gemini models often ship with **low default quotas** (single-digit to low-tens
  RPM). At ~1.14 audio-min/listener-min and ~30–90 s paragraphs, ~9 concurrent listeners
  generate on the order of **~10–20 synth requests/min**. A ~10-RPM quota would therefore
  co-bind with the aligner (or bind _below_ it), and — because it also caps the fallback —
  would be the true **hard** audio ceiling, not a soft one.
- **Action:** read the live quota in the GCP console / with a privileged SA, and file a
  quota-increase request in tandem with any aligner `max_instances` bump. Until then treat
  the ~9–22 concurrent-listener figure as **gated by an unverified upstream**.

## Recommendations (config-only knobs; nothing changed here)

Ranked by cost-effectiveness at raising the first bottleneck:

1. **Raise `max_instance_count` 5 → 20** (`terraform/aligner.tf:137`, one line).
   Quadruples fleet throughput → **~36–88 concurrent cold listeners**. Because the
   service is **scale-to-zero**, idle cost stays **$0**; you pay only for actual
   concurrent synth (~$0.003/audio-min, unchanged per minute). Near-free ceiling lift.
   *Caveat:* only effective if the **Vertex quota** and the Cloud Run regional CPU quota
   (default 4-vCPU × instances) clear it — do #2 alongside.
2. **Request a Vertex TTS quota increase** (RPM/TPM for the preview model, us-central1).
   Free; just a console/quota request. This is the true upstream cap and it also protects
   the Vercel fallback. Pair it with #1 — raising instances without headroom on Vertex
   just moves the 429 upstream.
3. **Cut per-listener synth demand** — reduce warm-ahead over-fetch (the planned
   duration-based warm-ahead vs. fixed `WARM_AHEAD = 3`, `audio-engine.ts:195`) and/or the
   `SYNTH_MIN_PER_LISTENED_MIN = 1.2` waste term. Every 0.1 shaved off demand is ~+9%
   listeners at fixed fleet size. Code change, no infra cost.

Not a ceiling knob (latency only): setting `min_instance_count = 1` removes the
first-play cold start but costs ~$270/mo idle (4 vCPU + 4 GiB warm) and does **not** raise
throughput — omit it from a capacity change.

## Assumptions & fragility (which way they move the ceiling)

- **Vertex quota unread** — if the preview quota is low it lowers the ceiling (co-binds);
  if it is already high it is a no-op. *Biggest unknown; verify first.*
- **Concurrency overlap efficiency (η)** — the ~9-vs-~22 spread. If `concurrency = 4`
  fails to hide synth I/O (contention, memory, encode), the real number sits near the
  conservative ~9. Measurable from prod aligner request-duration + instance-count logs.
- **`SYNTH_MIN_PER_LISTENED_MIN = 1.2`** — the pricing model's softest parameter; scales
  demand inversely. Lower (heavy re-listening) → more listeners; higher (fast playback +
  warm-ahead waste) → fewer.
- **Peak-to-average = 4×** — if listening is more bursty (tighter commute peak), fewer
  users fit under a fixed concurrent ceiling; flatter usage supports more.
- **Engaged-share-of-signups = 40%** — pure illustration for the signup column; the
  active-user column is the load-bearing journey number.
- **Free users ≈ zero load** — assumes TTS gating holds (`canUseAudio`,
  `subscription-access.ts`); a synth path leaking to free would add demand.
