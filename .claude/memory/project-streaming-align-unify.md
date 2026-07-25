---
name: project-streaming-align-unify
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: ecdacf9a-bf26-4d9e-8b78-d44ae033c9a0
---

PR #127 (branch `feature/streaming-align-unify`, off main) — the B→C follow-up deferred in
[[project-sentence-refine-breathe]] / [[project-forced-alignment-streaming]]. Makes EVERY
alignment request stream per-sentence rows to the browser, and demotes the client poll to a
floor. Builds on [[project-forced-alignment]] (Phase 1 batch) + the revived Realtime delivery
(PR #122/#126).

**Human-checkpoint decisions (confirmed before coding):** B = "unify the engine" (not augment
as a separate path); C = "back off the poll once Realtime delivers" (not keep-unchanged / not
gate-on-health). KEY FINDING surfaced at planning: "unify vs augment" is mostly cosmetic —
progressive batch emission REQUIRES the StreamingAligner (the offline full-pass computes every
sentence at once, so there's nothing to trickle), so "add incremental emission to /align"
necessarily means routing /align through the streaming engine. Only real trade-off is wall-time.

**B — unify the aligner engine (`services/aligner/`).** The batch `/align` path (cache-hit
replays / iOS-buffered / legacy / re-chunks — no live PCM to tee) emitted ONE final `done=true`
nudge. Now `align_key` ROUTES: `snippet_id`+`seg` present (a client waits) → `_align_incremental`
drives the SAME `stream_align`/`StreamingAligner` the live tee uses, fed from the decoded m4a
(16 kHz s16le PCM via new `audio.float32_to_pcm16` + `service._pcm16_chunks` 0.5 s slicer) →
progressive `done=false` rows then `done=true` + canonical object. Absent (`--backfill`/warm) →
`_align_offline` (the old offline full-pass; faster RTF~5 vs ~2, no progressive consumer). Both
write the IDENTICAL content-addressed object via the same scorer → interchangeable, **no
ALIGNER_VERSION bump** (output format unchanged; the two producers already coexist on a key).
`stream_align` gained a `source` tag (`"tee"` live vs `"stored"` m4a) on its logs. **Observability
change:** the client-facing batch path now logs `align.stream_done source=stored`, NOT `align.done`
(which is now backfill-only). `_align_incremental` keeps a pre-decode `alignment_exists` check so a
redundant re-poll skips the m4a download+decode, and enforces `MAX_AUDIO_SECONDS` (StreamingAligner
doesn't).

**Why feed 16 kHz works:** StreamingAligner resamples `src_rate`→16k; at `src_rate=16000` that's a
no-op, so the stored path feeds the model the SAME 16k frames `align_waveform` would. The only added
noise is the float32→s16le round-trip (≪ the ≤30 ms median gate). The existing
`test_streaming_pipeline` already proves StreamingAligner==offline; PR adds a fixture-gated
`test_stored_m4a_path_matches_offline` exercising the real `_pcm16_chunks`+16k path == offline.

**C — demote the poll (`src/hooks/useAlignment.ts`).** With every request streaming, Realtime is
PRIMARY (works since the #126 CSP `wss://` fix) and the bounded ladder is a safety-net floor.
`streaming` ref: once a seg gets its first `done=false` partial, `streaming.add(seg)` → its retries
use `pollDelayMs(attempt, streaming)` = a slow 20 s `ALIGN_POLL_FLOOR_MS` instead of climbing
`RETRY_DELAYS_MS`. WHY it matters beyond "wasted polls": each 204 re-poll re-fires a Cloud Run
`/align` (the read-through enqueues on a miss), so rapid retries STACK concurrent aligns for the
same seg while one streams — B makes that window longer, so the backoff prevents the pile-up. Floor
is BOUNDED (same 7-attempt cap → ~140 s backstop, usually cancelled earlier by the `done=true`→200).
If Realtime never delivers (no token / CHANNEL_ERROR / dropped socket), `streaming` never flips →
full ladder unchanged. Instant-on-hit (200 read-through) + the audio-certainty gate / breathing
(consume `alignedWeights`) untouched. `pollDelayMs` is pure + unit-tested
(`tests/unit/alignment-poll-cadence.test.ts`); the partial→backoff wiring is device/preview-only.

**Test infra on a fresh VM:** torch ISN'T preinstalled. `test_service.py` imports `aligner.service`
→ pulls torch (audio.py/align.py top-level), so it's a LOCAL gate (NOT in `aligner.yml`'s torch-free
CI set: normalize/fold/confidence/config/streaming_online). Bootstrap: `python3 -m venv
/home/claude/aligner-venv` → `get-pip.py` → `pip install torch torchaudio --index-url
https://download.pytorch.org/whl/cpu` (2.11.0+cpu) + pytest/num2words/soundfile/fastapi/httpx.
`test_service` mocks `aligner.streaming.StreamingAligner` (FakeStreamingAligner finalizing on the
2nd push) + `decode_m4a_to_16k_mono` → fast, no model load. The heavy fixture tests
(`/home/claude/aligner-fixtures`) skip without Vertex creds — engine-equivalence is the local gate.

**PREVIEW VALIDATION (2026-06-21, pr127) — core works; UI follow-ups filed.** Preview confirmed:
`align.applied mode=aligned` for ~every paragraph, B's `align.stream_done source=stored` rows live,
alignments landing 4–9s (rtf_wall ~9). Issues opened for the UI-integration gaps (NOT #127 regressions):
**#128** reading view paints ESTIMATED scrubber markers/highlight on a sequentially-reached cold
paragraph then shifts (no breathing) — `seek.highlight source=estimate` proves it; gate is by design
(exempts sequential playback + sentence 0; breathing scoped to active+pending-seek). **#129** seg-126
applied a 15.5s alignment to an ~85s clip + client/server seg-index TEXT disagreement → highlight races
ahead "in silence"; likely stale-bundle/PWA seg-drift (reverify on a clean single-build load FIRST).
**#130** player scrubber↔highlight desync + frozen/unrecoverable player time on scrub/pause mid-play
(pre-existing player layer, owner's own pass). **#131** see cold-start gotcha next.

**GOTCHA — the aligner cold-start is a BURST SCALE-UP, NOT scale-from-zero; `minScale=1` does NOT fix it
(#131).** Confirmed in PROD after #127 merged: the new revision `aligner-00029-m7f` (minScale=1, 100%
traffic) still logged **4× `aligner.startup` at session start** (prod 14:26:53–59, as align traffic
began), then stayed warm. Root cause: a session start fires several alignments AT ONCE (warm-ahead
window + per-paragraph cold-tee `/align/stream`), so Cloud Run scales `1 → ~5` (maxScale=5) and
instances 2–5 cold-boot (~20s torch+model load each); minScale=1 only pre-warms ONE. This affects
PROD sessions too — NOT just aligner-PR previews (my earlier "next worker hits warm prod, unaffected"
was WRONG). FIX (PR #132, terraform-only): `max_instance_request_concurrency` 1→4 so the ONE warm instance serves
the whole burst (cold-boots ~4→0-1, no extra idle cost) + `ALIGNER_THREADS` 4→2 (MANDATORY cap —
model.py applies it via torch.set_num_threads). 4-core bench (== the 4 vCPU instance; CAN'T bench on
prod — conc=1 spreads load not contends): conc=4/thr=4 UNcapped thrashes to rtf 1.6x + agg BELOW
baseline; conc=4/thr=2 holds rtf ~2x/align (still ahead of the 1x playhead) at full agg; single-align
thr=2=6.9x BEATS thr=4=6.3x (int8 wav2vec2 doesn't scale past 2 threads here, so thr=2 is optimal for
the common low-traffic case too). Memory-safe: streaming emits ~5s windows (tiny attention), not
full-clip passes. APPLY GOTCHA (#120): terraform-only → aligner.yml doesn't run; terraform.yml
auto-applies → NEW revision; verify traffic serves it (re-pin by name if it lands 0%/latest). Other
levers considered: raise minScale (≈linear PERMANENT idle cost — prod min is 24/7, NOT "short-lived"
like previews), or throttle the warm-ahead burst. Separately,
a `--no-traffic` TAGGED preview revision ALSO won't stay warm at idle even at minScale=1 (min-instances
only honored for revisions in the traffic split). Teardown IS correct (`aligner-cleanup.yml` deletes the
tagged revision + branch `ALIGNER_URL` on PR close).

**DEPLOY (operator, NOT done by this PR):** aligner (Cloud Run) + app (Vercel) ship via different
pipelines. Aligner deploy is human-gated with the #120 traffic-pin footgun — plain `gcloud run
deploy` lands at 0% traffic; LIVE deploy MUST `update-traffic --to-revisions <new>=100` (denied to
the agent). Realtime delivery is device/preview-only validatable — confirm on a preview deploy with
Brave Shields DOWN (Brave blocks `*.sentry.io` → client telemetry vanishes): expect
`align.stream_partial` flowing, `align.stream_done source=stored`, `align.miss streaming=true`,
`align.realtime_status SUBSCRIBED`.
