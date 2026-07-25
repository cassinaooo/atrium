---
name: project-capacity-estimate
description: "Capacity estimate (PR #250): current autoscaling config supports ~63-219 concurrent cold listeners (after #252 max 5→50 + #253 2.5-pro); FIRST bottleneck = aligner Cloud Run (50 inst × 4 conc); model in scripts/capacity-model/ + docs/capacity-estimate.md"
metadata: 
  node_type: memory
  type: project
  originSessionId: 1a04e867-e1eb-46aa-ac7e-8471f7d95e9a
---

Max-users desk analysis, built 2026-07-20 (PR #250, branch
`analysis/capacity-estimate`). Extends [[project-pricing-cost-model]] (per-user
synth demand) and [[project-customer-journey]] (segment vocab). Read-only — no
load test, nothing reconfigured.

**Where:** `docs/capacity-estimate.md` (analysis) + `scripts/capacity-model/`
(`params.ts` = every config value as a Sourced param, `model.ts` pure math,
`report.ts`+`run.mjs --write` regenerate the doc tables between
`capacity-model:begin/end` markers). `tests/unit/capacity-model.test.ts` (14
tests, hand-derived expecteds) guards math + doc-sync — editing params without
`--write` fails CI. Mirrors the `scripts/cost-model/` pattern exactly.

**Headline:** current config supports **~9–22 concurrent cold (fresh-content)
listeners**; conservative ~9, optimistic ~22. [SUPERSEDED — see UPDATE below] ≈ **~325–790 median-persona
active (demo/trial/full) users** (~800–2,000 signups at an assumed 40% engaged
share). Light persona → several thousand; heavy → ~65–160.

**Bottleneck ranking:**
1. **Aligner Cloud Run — FIRST, and SOFT.** Live config `max_instances=5 ×
   concurrency=4 = 20` in-flight paragraphs (gcloud run describe +
   `terraform/aligner.tf:127,137`; 4 vCPU/4 GiB, scale-to-zero). **KEY FACT: in
   prod, cold per-paragraph streaming playback synthesizes THROUGH the aligner**
   — `src/app/api/snippets/[id]/tts/route.ts:149` → `relaySynthFmp4` → aligner
   `/synth` (synth+align+encode in one process). Vercel→Vertex direct synth is
   only the FALLBACK when the relay declines (429/down, `route.ts:172-180`),
   whole-snippet, or native/iOS<17.1 buffered. So past ~9–22 the aligner 429s and
   audio spills to Vercel — audio still plays, only live alignment degrades to the
   char estimate. Not a hard failure.
2. **Vertex TTS quota — the unread shared upstream.** BOTH synth paths hit the
   same project/model (`reader-app-496702` / `gemini-3.1-flash-tts-preview` /
   us-central1). Could NOT read the live RPM/TPM — `claude-vps@` SA is
   permission-denied on `serviceusage.quotas.get` for aiplatform (2026-07-20). If
   the preview default is low (~10 RPM) it CO-BINDS with or below the aligner and
   is the true HARD audio ceiling. **Verify with a privileged SA/console before
   scaling instances.** Most fragile assumption. **KEY: prod runs a PREVIEW model
   whose quota Google may not raise — file the quota-increase against the
   NON-preview `gemini-2.5-flash-tts` instead** (verified working, half the cost;
   swap on PR #251, see [[reference_vertex_tts]] addendum). For a concrete
   200-instance ask: ~800 concurrent Vertex calls / ≥6k RPM / ≥3M audio-out TPM;
   also raise Cloud Run regional CPU to ≥1000 vCPU + a billing alert (full-tilt
   200 inst ≈ $3.5k/hr TTS). Recommended interim max = 50, not 200.
3. Supabase / Vercel / PostHog / Sentry — thousands of users; not binding.

**Math (all sourced):** per-request occupancy = `60/3.5 synth + 60/5 align =
29.1 s`/audio-min serial (= the cost-model Cloud-Run basis); `concurrency=4`
overlaps synth I/O behind align CPU toward the `60/5=12s` align-bound floor →
per-instance 2.06–5.0 audio-min/min → fleet ×5 = 10.3–25.0 ÷ demand
`1.2×0.95=1.14` audio-min/min per listener = ~9–22. Three independent methods
(throughput / raw 20-slot count / inverted $0.0031-per-audio-min) all agree.

**Cheapest knobs (config-only, recommendations — nothing changed):** (1)
`max_instance_count` 5→20 (`aligner.tf:137`, one line) → ~36–88 concurrent;
scale-to-zero keeps idle cost $0. (2) Vertex TTS quota-increase request (free;
the shared upstream — pair with #1). (3) cut warm-ahead over-fetch
(`WARM_AHEAD=3`, `audio-engine.ts:195`) / the `SYNTH_MIN_PER_LISTENED_MIN=1.2`
demand term. NOT a ceiling knob: `min_instances=1` only removes cold-start
(~$270/mo idle), no throughput gain.


**UPDATE 2026-07-20 (post-action, PR #250 refreshed):** numbers revised — aligner `max_instance_count` raised **5→50** (#252 MERGED, the top rec — now DONE) and prod switched to the SLOWER GA `gemini-2.5-pro-tts` (#253, ~2.0× RT synth vs flash 3.5×). New ceiling **~63–219 concurrent cold listeners** (was ~9–22) ≈ **~2,256–7,895 median active users**. Serial occupancy now 60/2.0+60/5=42s; fleet 71–250 audio-min/min ÷1.14. Vertex quota worry DEFUSED: model is now GA → quota is RAISABLE (routine console request; size to ~200 concurrent calls). Next lever = 50→200 instances (needs Cloud Run 800-vCPU quota + Vertex headroom + billing alert; ~$3.5k/hr at full tilt).