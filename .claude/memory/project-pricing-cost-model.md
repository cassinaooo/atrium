---
name: project-pricing-cost-model
description: "Cost-per-user model + pricing analysis (PR #245): ~$0.07/listened-min (90% TTS), $3.99 underwater for all personas, rec $11.99 + 300-min quota; model in scripts/cost-model/, doc in docs/pricing-cost-model.md"
metadata:
  type: project
---

Cost-per-user model + pricing recommendation, built 2026-07-17 (PR #245, branch
`analysis/pricing-cost-model`). Extends [[project-customer-journey]] (tiers,
$3.99 Stripe price) and [[project-listening-engagement]] (listening telemetry).

**Where:** analysis + generated scenario tables in `docs/pricing-cost-model.md`;
parameterized TS model in `scripts/cost-model/` (`params.ts` = every unit price
and usage assumption as a named Sourced value; `model.ts` pure math; regenerate
tables with `node scripts/cost-model/run.mjs --write`).
`tests/unit/cost-model.test.ts` guards doc/code sync (doc must contain the exact
rendered report) — **editing params without re-running `--write` fails CI**.

**Headline conclusions:**
- Marginal cost ≈ **$0.07/listened-min**, ~90% of it Gemini TTS synthesis; user
  cost/month light(90 min)≈$6.3, median(300)≈$21, heavy(1500)≈$105.
- The prod **$3.99/mo price is underwater for every persona** (median −492%
  margin); competitors (Speechify/ElevenReader/Matter/Readwise) cluster $8–12/mo.
- Rec: **$11.99/mo + 300-min/mo fair-use quota** as bounded learning-phase
  pricing; TTS unit-cost reduction is the top lever; never offer unlimited.

**KEY MEASUREMENT — TTS billing rate is ~2× the cited number.** Live probes of
`gemini-3.1-flash-tts-preview` on our prod Vertex project (usageMetadata, the
billing basis) billed **~46–52 audio tokens/sec** across 4 of 5 probes (one
returned exactly 25.0, unexplained). Third-party consensus says 25 tok/s;
Google publishes NO official audio-output rate and NO Vertex TTS SKU (price
anchor = Gemini API page: $20/1M audio-out, $1/1M text-in; 2.5-flash-preview-tts
is $10/1M). At 48 tok/s → **$0.058/audio-min**. Re-verify against a real GCP
invoice before irreversible pricing moves; raising the 48-vs-25 question with
Google is worth 2× on the dominant cost. Probe method: POST :generateContent
with responseModalities AUDIO, read usageMetadata.candidatesTokenCount vs PCM
duration (24kHz s16 mono → bytes/48000). Voice pacing is NON-deterministic
(same text: 64s vs 115s runs; tokens track duration, not text).

**Other measured facts (2026-07-17):** prod = 6 users, 88 snippets (median
17.5k chars ≈ 19 audio-min, mean 54k), audio cache 802 MB m4a ≈ 28 h ever
synthesized; Supabase org is on FREE plan (storage already >1 GB cap — Pro $25
imminent); aligner Cloud Run compute ≈ $0.003/audio-min (4vCPU, synth 3.5×RT +
align RTF5); egress/storage are noise; refine ≈ $0.038/mean-doc call; Stripe
2.9%+30¢+0.7% Billing = 11% of gross at $3.99.

**Usage anchors (cited in the doc):** Edison Podcast Consumer 2024 — weekly
listeners mean 7h43m/wk, median ~3.5–4h/wk, top 23% ≈ half of hours; Super
Listeners 11.2h/wk; APA audiobooks ≈ 3.5h/mo. Personas = podcast hours × 25–45%
capture fraction → 90/300/1500 min/mo. Softest parameter:
`SYNTH_MIN_PER_LISTENED_MIN = 1.2` (speed + warm-ahead waste; no telemetry yet —
`reading.engagement` sums will eventually replace personas with observed deciles).

**Agent access notes:** PostHog HogQL works via project-scoped token at
`POST us.posthog.com/api/projects/@current/query/` (the `/api/projects/` listing
403s on scoped keys). Stripe prod price read via rk_live agent token
(price_1TtJceHfMKa6jBxIDi98wQJX = $3.99/mo); LISTING SUBSCRIPTIONS is
classifier-blocked (customer PII) — query prices/products only.
