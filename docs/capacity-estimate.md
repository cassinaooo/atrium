# Capacity estimate — max users on the current autoscaling config

Status: desk analysis, 2026-07-20 (branch `analysis/capacity-estimate`). Read-only:
no load test. Builds on [`docs/pricing-cost-model.md`](./pricing-cost-model.md)
(per-user listening + synth cost) and [`docs/customer-journey.md`](./customer-journey.md)
(segment vocabulary).

> **Updated 2026-07-20 (post-action).** Two things changed since the first pass and
> are now reflected below: the aligner `max_instance_count` was raised **5 → 50**
> (PR #252, merged — the top recommendation, now done), and prod switched to the
> **slower** GA `gemini-2.5-pro-tts` (PR #253, ~2.0× RT synth vs flash's 3.5×). Net:
> the ceiling moved from ~9–22 to **~63–219 concurrent cold listeners** — the 10×
> instance bump dominates the ~1.4× per-instance slowdown from Pro. And because the
> model is now **GA (not preview)**, its Vertex quota is **raisable**, defusing the
> biggest fragile assumption.

**Reproducible:** every input is a named, sourced parameter in
[`scripts/capacity-model/params.ts`](../scripts/capacity-model/params.ts); the math is
pure functions in [`model.ts`](../scripts/capacity-model/model.ts). Regenerate the tables
below with `node scripts/capacity-model/run.mjs --write`. A unit test
(`tests/unit/capacity-model.test.ts`) fails CI if the tables drift from the code.

## TL;DR

- **The current config supports ~63–219 concurrent cold listeners; the first
  bottleneck is the aligner Cloud Run service (`max_instances = 50 × concurrency 4`).**
  Conservatively **~63**, optimistically **~219**, depending on how well
  `concurrency = 4` hides Gemini-synth I/O behind alignment CPU.
- In journey terms that is roughly **~2,300–7,900 actively-listening (demo/trial/full)
  users at the median persona** (≈ **~5,600–19,700 total signups** at an assumed 40%
  engaged-share), because listening is spread across the day. Lighter personas
  support tens of thousands; a heavy-listener base saturates at ~450–1,600.
- **It is a _soft_ limit.** Past it, `relaySynthFmp4` gets a Cloud Run 429 / queue,
  returns `null`, and synthesis **spills to the Vercel→Vertex fallback**
  (`route.ts`) — audio still plays; only the live forced-alignment upgrade
  degrades to the char-weight estimate.
- **The remaining unmeasured ceiling is the Vertex TTS quota** (RPM/TPM for
  `gemini-2.5-pro-tts` in us-central1) — read is permission-denied for the analysis
  SA. Both the aligner _and_ the Vercel fallback share it. But the model is now **GA**,
  so a quota increase is a routine console request (the old preview-model worry is
  gone). At ~63–219 concurrent listeners the request rate is ~roughly 100s of RPM —
  size the quota to that. See §Vertex.
- The top recommendation (raise `max_instance_count`) is **done** (5 → 50, #252). Next
  lever if you push past ~219 concurrent: **200 instances + a matching Vertex quota +
  Cloud Run regional-CPU bump** (see §Recommendations).

## Why the aligner is in the audio path

In prod, cold **per-paragraph streaming playback synthesizes _through_ the aligner**,
not through Vercel. `src/app/api/snippets/[id]/tts/route.ts:149` routes a cache-miss,
per-paragraph, MSE/MMS request to `relaySynthFmp4` → the aligner's `/synth`, which
**synthesizes (Vertex) + forced-aligns + AAC-encodes** in one process and streams fMP4
back. This is the dominant playback path (per-paragraph reading view on any modern
Android/iOS 17.1+ device). Vercel→Vertex direct synth (`synthesizeSpeech`,
`streamSpeechFmp4`) handles only: cache hits' absence (whole-snippet), native/iOS<17.1
`?buffered=1`, and **the fallback when the relay declines**. So the
aligner's `50 × 4` capacity gates cold-content throughput, with graceful spillover.

## Component inventory & ceilings

| Component | Configured limit (source) | Concurrent-listener ceiling | Binds? |
|---|---|---|---|
| **Aligner Cloud Run** | 50 instances × 4 concurrency, 4 vCPU/4 GiB, scale-to-zero — `terraform/aligner.tf:127,137,145` (#252) | **~63–219** | **FIRST (soft)** |
| **Vertex TTS quota** | RPM/TPM for `gemini-2.5-pro-tts` @ us-central1 — UNREAD (SA lacks `serviceusage.quotas.get`) but the model is **GA so quota is raisable** | size to ~100s of RPM at this concurrency | shared upstream; raise alongside instances |
| **Supabase (Postgres + Storage)** | Supavisor transaction pooler; `pg` pool `max = 10`/Vercel instance (`pg.ts:61`); free→Pro tier | thousands (query rate is per-action, not per-audio-second; pooler multiplexes) | no |
| **Vercel functions** | Pro plan (`maxDuration = 300`, `route.ts:21`); high default function concurrency | thousands (serving is cheap; fallback synth adds ~17 s function-seconds each) | no |
| **PostHog** | 1M events/mo free (`params.ts` fixed costs) | thousands of users before 1M events/mo | no |
| **Sentry** | sampled errors + structured logs | not a throughput limit | no |

The aligner saturates one to two orders of magnitude before any of the stateful/plan
limits, so it — with the Vertex quota as its shared upstream — sets the ceiling.

## The math

Per-request occupancy: **`gemini-2.5-pro-tts` synth streams at ~2.0× realtime**
(measured 2026-07-20; Pro is ~1.7× slower than flash's 3.5×) and alignment runs at
**RTF 5**, so one audio-minute occupies an instance for `60/2.0 + 60/5 = 42 s`
_serially_. `concurrency = 4` (+ `ALIGNER_THREADS = 2`) exists specifically to overlap
the synth I/O-wait of one request with the alignment CPU of another
(`aligner.tf:114-127`), pushing per-instance throughput up toward the **align-bound**
floor of `60/5 = 12 s`/audio-min (unchanged by the model swap — alignment CPU is the
same). The true rate sits between those ends; the band below brackets it
(`η = 0` serial → `η = 1` fully overlapped).

Per continuously-listening user, demand = `SYNTH_MIN_PER_LISTENED_MIN × FRESH_CONTENT_SHARE
= 1.2 × 0.95 = 1.14` audio-min of synth per wall-minute of listening (re-listens hit the
content-addressed cache for free). Concurrent listeners = fleet throughput ÷ that demand.

With **50 instances** the fleet does **71–250 audio-min/min**, so ÷ 1.14 = **~63–219
concurrent cold listeners**. The conservative **~63** is what the config _guarantees_
(serial occupancy); **~219** needs the `concurrency = 4` overlap to work as designed
(align-bound). Cross-check: the raw slot count `50 × 4 = 200` in-flight paragraphs ÷
~1.5–2 slots a steady cold listener keeps busy → ~100–130, inside the band.

<!-- capacity-model:begin (generated by scripts/capacity-model/run.mjs - do not edit by hand) -->

### Aligner throughput (the first bottleneck)

| Quantity | Value | Basis |
|---|---|---|
| Fleet capacity | 50 instances × 4 concurrency = 200 in-flight paragraphs | live config |
| Serial occupancy | 42.0 s/audio-min | 60/2 synth + 60/5 align |
| Align-bound occupancy | 12.0 s/audio-min | 60/5 (synth I/O hidden by concurrency) |
| Per-instance throughput | 1.43–5.00 audio-min/min | serial → align-bound |
| **Fleet throughput** | **71.4–250.0 audio-min/min** | × 50 instances |
| Demand per listener | 1.14 audio-min/min | 1.2 synth/listened × 0.95 fresh |
| **Concurrent cold listeners** | **62.7 (conservative) – 219.3 (optimistic)** | fleet ÷ demand |

Headline: the aligner sustains **~63–219 concurrent cold (fresh-content) listeners** before it saturates. Past that it is a SOFT limit — synth spills to the Vercel→Vertex fallback (audio still plays; live alignment degrades to the estimate).

### Mapped to the customer journey

Only audio-enabled users (demo / trial / full) load the aligner; free-tier users have TTS disabled and add ~zero demand. Assumes a 4× peak-to-average concurrency factor and a 40% engaged-share-of-signups (both assumed — see §Assumptions).

| Persona | Listen min/day | Peak concurrent / user | Active (audio-enabled) users | Illustrative total signups |
|---|---|---|---|---|
| light | 3 | 0.0083 | 7,519–26,316 | 18,797–65,789 |
| median | 10 | 0.0278 | 2,256–7,895 | 5,639–19,737 |
| heavy | 50 | 0.1389 | 451–1,579 | 1,128–3,947 |

<!-- capacity-model:end -->

## Vertex TTS quota — the shared upstream (now raisable)

The analysis SA (`claude-vps@`) is **permission-denied** on `serviceusage.quotas.get` for
`aiplatform.googleapis.com`, so the live RPM/TPM still can't be read from here. But the
picture improved:

- Both synth paths — the aligner `/synth` **and** the Vercel fallback — call the **same**
  Vertex project (`reader-app-496702`) / model (`gemini-2.5-pro-tts`) / region
  (us-central1). They share one quota.
- The model is now **GA** (was preview). GA models have standard, **raisable** quotas — so
  this is a routine console request, not the "preview quota may be frozen" risk the first
  pass flagged. At ~63–219 concurrent listeners and ~30–90 s paragraphs the synth-request
  rate is on the order of **~100s of RPM**; size the quota to that with headroom.
- **Action:** read the live quota with a privileged SA / console and confirm it clears the
  50-instance fleet (~200 concurrent Vertex calls at full tilt); request an increase if not.

## Recommendations

1. **`max_instance_count` 5 → 50 — DONE** (PR #252, merged). This was the top lever; it
   lifted the ceiling ~10× (~9–22 → ~63–219) at **$0 idle** (scale-to-zero). No further
   action.
2. **Confirm/raise the Vertex TTS quota** for `gemini-2.5-pro-tts` (us-central1) to cover
   ~200 concurrent calls. Free console request; it also protects the Vercel fallback.
3. **Next lever if you push past ~219 concurrent:** `max_instance_count` **50 → 200**
   (one line) → **~250–880 concurrent**. Needs a **Cloud Run regional-CPU quota** bump
   (200 × 4 = 800 vCPU, above the default) **and** the Vertex headroom from #2. Guard the
   cost: at full 200-instance tilt TTS runs ~$3.5k/hr, so add a billing alert.
4. **Cut per-listener synth demand** — reduce warm-ahead over-fetch (`WARM_AHEAD = 3`,
   `audio-engine.ts:195`) and/or the `SYNTH_MIN_PER_LISTENED_MIN = 1.2` term. Every 0.1
   shaved is ~+9% listeners at fixed fleet size. Code change, no infra cost.

Not a ceiling knob (latency only): `min_instance_count = 1` removes the first-play cold
start but costs ~$270/mo idle and does **not** raise throughput.

## Assumptions & fragility (which way they move the ceiling)

- **Vertex quota unread** — now GA so raisable; if the current limit is already high it is
  a no-op, else a routine bump. *Verify it clears ~200 concurrent calls.*
- **Pro synth rate ~2.0× RT** — measured buffered (~1.1×) then extrapolated to streaming;
  if the real streaming rate is lower, per-instance throughput (and the conservative ~63)
  drops proportionally. The align-bound ~219 is unaffected (alignment CPU is model-agnostic).
- **Concurrency overlap efficiency (η)** — the ~63-vs-~219 spread. If `concurrency = 4`
  fails to hide synth I/O, the real number sits near the conservative ~63. Measurable from
  prod aligner request-duration + instance-count logs.
- **`SYNTH_MIN_PER_LISTENED_MIN = 1.2`** — the pricing model's softest parameter; scales
  demand inversely. Lower (heavy re-listening) → more listeners; higher (fast playback +
  warm-ahead waste) → fewer.
- **Peak-to-average = 4×** — if listening is more bursty (tighter commute peak), fewer
  users fit under a fixed concurrent ceiling; flatter usage supports more.
- **Engaged-share-of-signups = 40%** — pure illustration for the signup column; the
  active-user column is the load-bearing journey number.
- **Free users ≈ zero load** — assumes TTS gating holds (`canUseAudio`,
  `subscription-access.ts`); a synth path leaking to free would add demand.
