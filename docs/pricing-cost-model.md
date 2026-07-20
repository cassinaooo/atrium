# Cost-per-user model & pricing analysis

Status: analysis, 2026-07-17. Owner-confirmed framing: base case uses the
**empirically measured** TTS billing rate, prices **today's system** (no
unbuilt efficiencies in the base case), targets **~70% gross margin**, and
both the price point and a listening quota are open to change.

**Reproducible:** every input is a named, sourced parameter in
[`scripts/cost-model/params.ts`](../scripts/cost-model/params.ts); the math is
pure functions in [`model.ts`](../scripts/cost-model/model.ts). Regenerate the
tables below with `node scripts/cost-model/run.mjs --write` (print-only without
`--write`). A unit test (`tests/unit/cost-model.test.ts`) fails CI if these
tables drift from the code.

## TL;DR

> **DECISION (2026-07-20).** Prod now runs **`gemini-2.5-pro-tts`** (PR #253, Iapetus
> voice) — so the live cost basis is the **"optimistic rate (25 tok/s)"** scenario
> below (~**$0.038/listened-min**, median ≈ **$11.6/mo**), *not* the 3.1 "base". Price
> set to **USD 9.99 / BRL 14.99** per month (multi-currency Stripe price, `lookup_key`
> `atrium_monthly`), superseding the earlier $11.99 recommendation. **Flag:** BRL 14.99
> ≈ **USD 2.78** at ~5.4 BRL/USD — a ~72% regional discount and well below the
> cost-to-serve. **Owner-confirmed intentional** (Brazil-market pricing; USD subscribers
> subsidize the negative BR margin), NOT a direct-conversion mistake. The 300-min/mo fair-use quota
> still bounds the heavy tail. The rest of this doc is the original 3.1-based analysis.

- Marginal cost is **~$0.07 per listened minute**, ~90% of it Gemini TTS
  synthesis. Cost per user/month: **light ≈ $6.3, median ≈ $21, heavy ≈ $105**.
- The live **$3.99/mo** price is deeply underwater for *every* persona under
  unlimited listening (median margin ≈ **−492%**). No consumer price point
  sustains unlimited median usage at today's unit costs.
- Two cost levers change the game ~3×: the billing-rate question (we measured
  **~48 audio tokens/sec billed**, 2× the commonly cited 25) and switching to
  `gemini-2.5-flash-preview-tts` (half the token price). Both together bring
  median-user cost to ~$6.4/mo.
- Recommendation (§ Recommendation): reprice to **$11.99/mo with a 300-min/mo
  fair-use quota** as learning-phase pricing, pursue the TTS cost levers as the
  top engineering priority, and don't scale paid acquisition until unit cost
  drops. The $3.99 price should not survive contact with real usage.

## Cost structure (how a listening minute costs money)

The audio pipeline is content-addressed-cached end to end (sha256 of
model+voice+spoken-text), so **cost accrues per *unique synthesized* minute,
not per listen**: re-listens are served from Supabase Storage (or free from
the browser's immutable cache). But saved articles are personal — nearly every
listened minute of fresh content is a first-ever synthesis, so listening ≈
synthesis for practical purposes (parameter `FRESH_CONTENT_SHARE = 0.95`).

Per synthesized minute:

1. **Gemini TTS audio-output tokens** (`gemini-3.1-flash-tts-preview`, $20/1M
   audio tokens) — the dominant driver. See § Empirical billing rate.
2. **Text-input tokens** — ~190 tokens/audio-min at $1/1M ≈ $0.0002. Noise.
3. **Cloud Run aligner** (4 vCPU/4 GiB, scale-to-zero) — co-located synthesis
   streams at ~3.5× realtime and forced alignment runs at RTF ~5, so one audio
   minute occupies the instance for ~29 s ≈ **$0.0031**.
4. **Storage** — 64 kbps AAC ≈ 0.48 MB/min ≈ $0.00001/month. Noise (the cache
   never evicts; at prod scale today the whole bucket is 1.3 GB).

Per *listened* minute: **egress** (Supabase $0.09/GB + Vercel $0.15/GB ≈
$0.0001). Noise. Vercel function compute for serving is inside plan credits at
current scale.

Per *use*: **Refine-with-LLM** (gemini-2.5-flash, $0.30/$2.50 per 1M) ≈
**$0.038 per mean-length document** (53.7k chars, measured in prod).

**Tier gating** (docs/customer-journey.md): the **free** tier has TTS disabled
→ ~zero marginal cost. **Demo** (until 24h after first 2-min engagement) and
**trial** (2 weeks post-card-add) get full features → real one-off acquisition
costs (table below).

**Fixed platform costs** (not per-user): Vercel Pro $20 + Supabase Pro $25
(org is on free today but storage already exceeds the free cap) + Sentry $0–26
+ PostHog $0 (≤1M events) ≈ **$45–71/mo** — amortization matters only below
~50 subscribers, so it's kept out of the per-user margins.

**Payments overhead**: Stripe 2.9% + $0.30 + 0.7% Billing. At $3.99 that is
**11% of gross**; at $11.99, 6.2%.

## Empirical billing rate (the single most important number)

Third-party sources put Gemini TTS audio output at **25 tokens/sec** (~$0.03
per audio minute at $20/1M). Google publishes no official audio-output token
rate. We probed the real endpoint on our prod Vertex project
(reader-app-496702, 2026-07-17), reading `usageMetadata` — the billing basis —
across five calls of 8–115 s:

| probe | audio duration | billed tokens | tok/s |
|---|---|---|---|
| 1 | 8.6 s | 443 | 51.8 |
| 2 | 64.4 s | 1,609 | **25.0** |
| 3 | 37.7 s | 1,890 | 50.1 |
| 4 | 30.2 s | 1,377 | 45.7 |
| 5 | 114.6 s | 5,339 | 46.6 |

Four of five probes bill at **~46–52 tok/s** (≈ $0.055–0.062/audio-min); one
returned exactly 25.0, unexplained. Per the owner's call, the **base case uses
48 tok/s** ($0.0578/audio-min incl. text-in) and 25 tok/s is the labelled
optimistic sensitivity. Worth raising with Google — if 25 is the intended
rate, our effective TTS cost halves. (Also note voice pacing is
non-deterministic: the same text rendered 64 s in one probe and 115 s in
another — tokens tracked duration, not text.)

## Usage assumptions (anchored in published listening data)

All retrieved 2026-07-17. Primary anchor: Edison Research.

- US weekly podcast listeners average **7h43m/wk**; the distribution is
  heavy-tailed — <1h: 5%, 1–3h: 33%, 3–5h: 21%, 5–10h: 18%, 10h+: 23% — so the
  **median is ~3.5–4 h/wk** and the top ~23% carry roughly half of all hours.
  [Edison, The Podcast Consumer 2024 (PDF)](https://www.edisonresearch.com/wp-content/uploads/2024/05/The-Podcast-Consumer-2024-Presentation.pdf) (May 2024).
- **Super Listeners** (5h+/wk) average **11.2 h/wk**.
  [Edison/ARM Super Listeners 2021](https://www.edisonresearch.com/super-listeners-2021-from-edison-research-and-ad-results-media/) (Feb 2022).
- Daily podcast consumers spend **5h11m/day with all audio, 36% with podcasts**
  (≈1h52m/day). [Edison, The Podcast Consumer 2026 via SSRS](https://ssrs.com/insights/the-podcast-consumer-2026/) (Jun 2026).
- The average American 13+ hears **~58 min/day of spoken-word audio** (25% of
  3h54m total audio). [Share of Ear Q4 2025](https://www.edisonresearch.com/podcasts-lead-am-fm-in-spoken-word-listening-marking-a-first/) (Feb 2026), [Nielsen/Edison "The Record"](https://ssrs.com/news/the-record-q4-u-s-audio-listening-trends/).
- Audiobook listeners average **3.8 books/yr ≈ 3.5 h/mo** — long-form TTS's
  closest analog is much lighter than podcasts. [APA 2026 survey](https://www.audiopub.org/surveys) (Jun 2026). Spotify's Premium
  audiobook allowance (15 h/mo) marks a market-validated heavy-user ceiling.

A single-purpose TTS reader captures only a slice of a person's spoken-word
time (podcasts/radio/audiobooks keep most of it). Applying a 25–45% capture
fraction, rising with engagement:

| Persona | Anchor | App minutes/month |
|---|---|---|
| **light** | bottom ~38% of weekly podcast listeners (<3 h/wk) × ~25% | **90** |
| **median** | median weekly podcast listener (~16 h/mo) × ~30% | **300** (10 min/day) |
| **heavy** | Super Listeners / daily consumers (~50 h/mo) × ~45% | **1,500** (50 min/day) |

Expect mean ≈ 2× median and the top quarter of users driving ~half of minutes
(mirrors Edison's distribution) — quota design must handle the tail, not the
mean. Early prod telemetry (PostHog `reading.engagement`, days old, n=2 real
users) shows ~11–20 listening min/day — between the median and heavy personas,
consistent with early adopters skewing engaged.

`SYNTH_MIN_PER_LISTENED_MIN = 1.2` converts wall-clock listening to billed
synthesis: playback speeds of 1–3× consume audio faster than wall time and
warm-ahead prefetches up to 3 clips that may never play, partly offset by
re-listens. No telemetry pins this yet — it's the model's softest parameter.

## Generated tables

<!-- cost-model:begin (generated by scripts/cost-model/run.mjs - do not edit by hand) -->

### Unit costs per TTS scenario

| Scenario | Synthesis $/audio-min | Cloud Run $/audio-min | Serve $/listened-min | Storage $/min-month | **All-in $/listened-min** |
|---|---|---|---|---|---|
| base (current model, empirical 48 tok/s) | $0.0578 | $0.0031 | $0.00011 | $0.00001 | **$0.0695** |
| optimistic rate (current model, cited 25 tok/s) | $0.0302 | $0.0031 | $0.00011 | $0.00001 | **$0.0381** |
| model switch (2.5-flash-tts $10/M, empirical 48 tok/s) | $0.0290 | $0.0031 | $0.00011 | $0.00001 | **$0.0367** |
| switch + optimistic (2.5-flash-tts $10/M, 25 tok/s) | $0.0152 | $0.0031 | $0.00011 | $0.00001 | **$0.0210** |

All-in applies the synthesized-to-listened factor 1.2 x fresh-content share 0.95. Refine adds $0.038 per call (mean-length document).

### Monthly marginal cost per persona

| Persona (listened min/mo) | base (current model, empirical 48 tok/s) | optimistic rate (current model, cited 25 tok/s) | model switch (2.5-flash-tts $10/M, empirical 48 tok/s) | switch + optimistic (2.5-flash-tts $10/M, 25 tok/s) |
|---|---|---|---|---|
| light (90) | $6.29 | $3.46 | $3.34 | $1.92 |
| median (300) | $21.01 | $11.57 | $11.16 | $6.44 |
| heavy (1500) | $104.74 | $57.54 | $55.49 | $31.89 |

### Margin at candidate prices (base scenario)

Net revenue is gross price minus Stripe 2.9% + $0.30 + 0.7% Billing. Negative = the user costs more than they pay.

| Gross price | Net/mo | light margin | median margin | heavy margin |
|---|---|---|---|---|
| $3.99 | $3.55 | -77% | -492% | -2853% |
| $7.99 | $7.40 | 15% | -184% | -1315% |
| $9.99 | $9.33 | 33% | -125% | -1023% |
| $11.99 | $11.26 | 44% | -87% | -830% |
| $14.99 | $14.15 | 56% | -48% | -640% |
| $19.99 | $18.97 | 67% | -11% | -452% |

### Listening minutes/month each price sustains

Minutes of monthly listening a subscription can fund at a given gross-margin target.

**base (current model, empirical 48 tok/s)** ($0.0695/listened-min)

| Gross price | at 70% margin | at 50% margin | at 0% margin |
|---|---|---|---|
| $3.99 | 15 min | 25 min | 51 min |
| $7.99 | 31 min | 53 min | 106 min |
| $9.99 | 40 min | 67 min | 134 min |
| $11.99 | 48 min | 80 min | 161 min |
| $14.99 | 61 min | 101 min | 203 min |
| $19.99 | 81 min | 136 min | 272 min |

**optimistic rate (current model, cited 25 tok/s)** ($0.0381/listened-min)

| Gross price | at 70% margin | at 50% margin | at 0% margin |
|---|---|---|---|
| $3.99 | 27 min | 46 min | 93 min |
| $7.99 | 58 min | 97 min | 194 min |
| $9.99 | 73 min | 122 min | 245 min |
| $11.99 | 88 min | 147 min | 295 min |
| $14.99 | 111 min | 185 min | 371 min |
| $19.99 | 149 min | 249 min | 498 min |

**model switch (2.5-flash-tts $10/M, empirical 48 tok/s)** ($0.0367/listened-min)

| Gross price | at 70% margin | at 50% margin | at 0% margin |
|---|---|---|---|
| $3.99 | 28 min | 48 min | 96 min |
| $7.99 | 60 min | 100 min | 201 min |
| $9.99 | 76 min | 127 min | 254 min |
| $11.99 | 92 min | 153 min | 306 min |
| $14.99 | 115 min | 192 min | 385 min |
| $19.99 | 155 min | 258 min | 517 min |

**switch + optimistic (2.5-flash-tts $10/M, 25 tok/s)** ($0.0210/listened-min)

| Gross price | at 70% margin | at 50% margin | at 0% margin |
|---|---|---|---|
| $3.99 | 50 min | 84 min | 169 min |
| $7.99 | 105 min | 176 min | 353 min |
| $9.99 | 133 min | 222 min | 445 min |
| $11.99 | 161 min | 268 min | 537 min |
| $14.99 | 202 min | 337 min | 675 min |
| $19.99 | 271 min | 452 min | 905 min |

### Acquisition funnel cost (one-off, per signup)

Demo assumes 45 listened minutes before conversion/expiry; trial assumes 150 minutes over 2 weeks.

| Stage | base (current model, empirical 48 tok/s) | optimistic rate (current model, cited 25 tok/s) | model switch (2.5-flash-tts $10/M, empirical 48 tok/s) | switch + optimistic (2.5-flash-tts $10/M, 25 tok/s) |
|---|---|---|---|---|
| demo | $3.13 | $1.71 | $1.65 | $0.94 |
| trial | $10.43 | $5.71 | $5.50 | $3.14 |

### Price needed per persona (base scenario)

| Persona | Monthly cost | price at 70% margin | price at 50% margin | price at 0% margin |
|---|---|---|---|---|
| light | $6.29 | $22.08 | $13.37 | $6.84 |
| median | $21.01 | $72.95 | $43.89 | $22.10 |
| heavy | $104.74 | $362.47 | $217.61 | $108.96 |

<!-- cost-model:end -->

## Competitive anchors (retrieved 2026-07-17)

- [Speechify Premium](https://speechify.com/pricing/): $139/yr ≈ **$11.58/mo**
  (or $29 month-to-month).
- [ElevenReader Ultra](https://elevenreader.io/pricing): **$11/mo** or $99/yr,
  free tier includes **10 h/mo** — ElevenLabs owns the TTS engine, so their
  marginal cost is a fraction of ours; do not price-match their limits.
- [Matter Premium](https://www.readless.app/blog/matter-app-pricing-2026):
  **$8/mo** ($60/yr).
- [Readwise Reader](https://www.readless.app/blog/readwise-reader-pricing-2026):
  **$9.99/mo** annual ($12.99 monthly).

The market clusters at **$8–12/mo** for premium read-it-later/TTS products.
$3.99 is below the category floor while carrying category-worst unit costs.

## Recommendation

**1. Reprice to $11.99/mo with a 300-min/mo fair-use listening quota.**
$11.99 sits inside the market band. 300 min covers the median persona's whole
month and the light persona ~3×. At today's costs this is still
margin-negative at full quota utilization (worst case ≈ −$10/mo per maxed-out
subscriber) — this is deliberately *learning-phase* pricing that bounds
downside while usage data accumulates, not end-state pricing. At $3.99 the
same maxed-out subscriber loses ≈ $17.5/mo and even a light user loses money;
keeping it merely converts every engaged subscriber into a liability.

**2. Treat TTS unit cost as the top engineering/vendor priority.** In order of
leverage: (a) resolve the 48-vs-25 tok/s billing question with Google (2×);
(b) evaluate `gemini-2.5-flash-preview-tts` at $10/1M — half price, and it was
the model in production until the 3.1 upgrade (2×); (c) cut warm-ahead waste.
If (a)+(b) land, median-user cost falls to ~$6.4/mo and $11.99 × 300 min
yields ~43% gross margin — off the 70% target but credible; 70% at ~160
min/mo included.

**3. Do not scale paid acquisition until unit cost drops.** A demo signup
costs ~$3 and a trial ~$10 in COGS alone at today's rates (table above) — fine
at current volumes, hostile at scale.

**4. Handle the heavy tail explicitly, never with "unlimited".** The top
quartile of listeners drives ~half the minutes; a heavy user on unlimited
costs ~$105/mo at today's rates (~$32/mo even in the cheapest scenario — a
70%-margin unlimited-heavy price would be ~$360/mo). Soft-cap at the quota
(pause + upsell, mirroring the existing paywall pattern) and consider a
$19.99 "intensive" tier (~270 min at break-even today, ~900 min after the
cost levers) once anyone actually hits the cap.

**5. Revisit with real data in ~8 weeks.** `reading.engagement` telemetry now
measures actual listened minutes per user; replace the podcast-anchored
personas with observed deciles and re-run this model (`--write`) before
committing to end-state pricing.

## Fragile assumptions (most likely wrong, and in which direction)

- **Billing tokens/sec (48)** — if 25 is right, all TTS costs halve
  (favorable). The five-probe sample is small; re-measure against an actual
  GCP invoice line before any irreversible pricing decision.
- **Preview-model pricing** — `gemini-3.1-flash-tts-preview` has no Vertex
  SKU; Google repricing at GA could move costs either way.
- **Personas** — podcast benchmarks may overstate a reading app's listening
  (articles < shows; capture fraction is a construct). Early real users
  (~11–20 min/day) suggest the median persona is roughly right, n=2. If usage
  skews lighter, margins improve.
- **`SYNTH_MIN_PER_LISTENED_MIN` = 1.2** — no telemetry; could plausibly be
  0.9 (heavy re-listening) to 1.6 (fast playback + aggressive warm-ahead
  waste). Directly scales the dominant cost term.
- **Free-tier cost ≈ 0** — assumes TTS gating holds and free users don't find
  synth paths (e.g. shares' pre-accept listen hits the sender's cache, fine;
  refine is gated).
