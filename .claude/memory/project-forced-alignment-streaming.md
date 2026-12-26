---
name: project-forced-alignment-streaming
description: Phase 2 streaming aligner — locked transport/design decisions for the feature/forced-alignment-streaming branch
metadata: 
  node_type: memory
  type: project
  originSessionId: 8f538e4c-2b26-40cb-a68c-79138f6270e5
---

Phase 2 of forced alignment (branch `feature/forced-alignment-streaming`, off main): stream the
aligner so a cold mid-paragraph play lands real timestamps DURING the first play. Builds on
[[project-forced-alignment]] (Phase 1 batch, PR #112). Spec: `prototypes/forced-alignment/ALIGNMENT_SERVICE_SPEC.md` §4.

**Locked decisions (human checkpoint, 2026-06-20):**
1. **Transport = PUSH/tee.** TTS route tees 24kHz s16le PCM (the exact played audio) from
   `streamSpeechFmp4`'s SSE loop (`tts.ts` `streamer.pushPcm` is the tee point) to the aligner via a
   streaming POST `/align/stream` (raw PCM body, metadata in query/headers). Decoupled/best-effort:
   client fMP4 stream NEVER coupled to aligner backpressure/health; drop tee → batch backstop on any
   failure. Rejected pull-and-synthesize (double cost, non-identical audio → wrong word).
2. **Algorithm = online-Viterbi** (NOT bounded-window re-align). Wire `streaming.py` chunked-emit
   (100ms overlap) ⊕ fixed-lag online CTC Viterbi (200ms=10 frames commit) into a genuinely
   INCREMENTAL live DP (carry dp vector + ring-buffer backpointers across PCM appends; current
   `_forward_dp`/`online_committed_ends` only REPLAY offline — the live incremental loop is NEW code).
   Reference oracle = the existing offline-equality proofs in `test_streaming.py`.
3. **Delivery = timing in the `alignment_ready` row.** Migration adds per-sentence timing to the row
   (or a sibling table) so the client applies finalized sentences WITHOUT a refetch. Client
   (`useAlignment.ts`) consumes the Realtime payload + applies progressively; `alignment-weights.ts`
   null-start trust boundary already does progressive apply (estimate for not-yet-finalized).
4. **Cold start = always-warm `min_instances=1`** (idle warm-instance cost: 4vCPU+4GiB idle @ $0.0000025/vCPU-s &
   /GiB-s × 730h × 5.15 BRL/USD). Keeps model resident → zero cold start. Authored in
   `terraform/app/aligner.tf` (gated by `enable_aligner`, NOT applied).

**Carry-forward invariant:** streaming is ADDITIVE. Char estimate = instant floor; Phase-1 batch =
backstop. Every failure (timeout/cold/overflow/truncation/aligner-down) degrades silently to estimate
then warms via batch. Stream-end still writes the SAME offsets-tagged object (`{key}.align.v{V}.{tag}.json`)
+ fires alignment_ready, so later plays are warm Phase-1 hits.

**Operator constraints:** AUTHOR infra don't apply; prod Supabase key OFF this VM (test vs
`prototypes/forced-alignment` clips + Vertex fixtures); MIT model only (WAV2VEC2_ASR_BASE_960H).

**Terraform CI gotcha (RESOLVED in main #119):** once the operator applied the aligner module,
the Terraform CI workflow's `TF_VAR_enable_aligner` was UNSET (false) → the plan computed count=0
for the now-in-state aligner resources → tried to DESTROY them → to destroy it must refresh their
IAM policies → CI SA `getIamPolicy` 403. Fix (main): set `TF_VAR_enable_aligner: "true"` in
`.github/workflows/terraform.yml` so the plan matches state. So a terraform PR that touches the
aligner needs main merged in. `terraform validate`/`fmt` pass regardless — the failure was
state-vs-config drift, not bad HCL.

**TRANSPORT CHANGED to buffered POST (undici can't stream the request body):** the duplex
streaming tee NEVER worked end-to-end — undici's `fetch(body: ReadableStream, duplex:'half')`
from Node/Vercel transmits a BROKEN request body (verified locally: aligner read 0 bytes; on
preview: PCM arrived but WITHOUT the 4-byte length header first → parsed PCM as a multi-MB mlen
→ `align.stream_bad_header`). The app's ReadableStream was built correctly (header first —
confirmed by reading it directly). Fix (`startAlignStream`, PR #118 `01fa3bf`): ACCUMULATE the
paragraph's PCM and send ONE BUFFERED POST at `end()` — `Buffer.concat([frameHeader, ...pcm])`,
no `duplex`. So the aligner runs at synth-END not live-during-synth (undici can't deliver live
anyway), still streams per-sentence rows + writes the canonical object (rtf ~5; lands during the
cold buffering wait — no second visit, no m4a re-download). `end()` resolves once the BODY is
UPLOADED (fetch resolves on response headers, ~1-2s); the TTS route AWAITS it in `onComplete`
(the "lands before freeze" lifecycle, like the cache write) so an 8MB body isn't cut by the
serverless freeze; the NDJSON response drains in the BACKGROUND (the aligner's daemon worker
writes the object/rows server-side even if the app stops reading). Diagnose undici stream issues
by replaying `startAlignStream`'s body construction with Node `fetch` against a local uvicorn.

**Endpoint body-read bug — THREE iterations, final = read-up-front (`3ab2439`):** the worker
silently never ran across two earlier cuts, each masked by the batch backstop ("worked in general"):
(1) read `request.stream()` in a DETACHED `loop.create_task` → uvicorn/ASGI never pumps it → empty
200 / "truncated response"; (2) read `request.stream()` LAZILY inside the StreamingResponse `_body`
generator → 200 headers go out FIRST → the app's buffered `fetch` resolves → the Vercel function
FREEZES → the body read then raises `starlette.requests.ClientDisconnect` before a single byte
(surfaced as `Exception in ASGI application` on preview; NO `align.stream_recv`). **The lazy-read
"fix" was itself the bug under buffered transport.** FINAL FIX: since undici can't stream a duplex
body anyway, drop the read-then-stream dance entirely — `body = await request.body()` reads the WHOLE
buffered POST UP FRONT while the client is still awaiting the response (its fetch hasn't resolved —
no headers sent yet), parse the length-prefixed header, slice PCM, start the daemon worker (fed the
buffered PCM in ~0.5 s `src_rate`-byte slices to preserve progressive-emission cadence), then stream
NDJSON. The worker runs to completion server-side (writes object + `done=True` row) regardless of
whether the app drains the response. Because the body is fully sent before any response, in-process
ASGI transports NO LONGER deadlock — but `tests/test_stream_endpoint.py` still uses a REAL uvicorn
subprocess (most realistic) and now posts ONE buffered framed body like the app, asserting the worker
reached storage. Reproduce locally: header-first buffered POST via Node `fetch` against a local
uvicorn (`/home/claude/aligner-fixtures/run_buffered.py`) → old code logs ClientDisconnect, new code
logs `align.stream_recv` + worker runs. Endpoint logs are `align.stream_recv` → server-side
`align.stream_start` → `align.stream_done` (the authoritative success signal; the app's TS
`align.stream_done` from the background drain may be cut by the freeze). `align.stream_first_chunk`
is GONE (no first-chunk concept now); `stream_bad_header`/`stream_no_meta`/`stream_bad_meta`/
`stream_client_gone` all return 204. Also: `insert_alignment_ready` now sends
the new columns ONLY for streaming rows, so the Phase-1 batch nudge still works on a DB without the
Phase-2 migration (preview returned `align.ready_insert_failed status=400` until the migration lands
on merge — best-effort, degrades to the client poll). To invoke the aligner from the VM:
metadata-server identity token with `format=full` (gcloud `print-identity-token` omits the `email`
claim → Cloud Run rejects with a Google-edge 404); `/healthz` is GET-only and 404s by design — probe
auth with `POST /align` (FastAPI 422 = reached the app). `/align` 500s are TWO different failures —
don't lump them: (a) `Client error '400 Bad Request' …<key>.m4a` = the cold-poll race (client polls
before the audio is cached → Supabase 404), genuinely SELF-HEALING via the retry ladder; (b)
`moov atom not found … pipe:0` = a malformed/TRUNCATED cached `.m4a` for that content key, NOT
self-healing — it's content-addressed, so every retry re-fetches the same poison object and fails
identically forever (seen on segs 0/2 preview + seg 40 prod). The streaming path is IMMUNE (aligns the
teed PCM, never re-decodes the m4a) but only on a COLD play; an already-cached-but-broken key keeps
batch-failing. If `moov` is truly missing the BROWSER can't play it either (so that paragraph may be
silent, not just unaligned) — open question whether to harden the decode (seekable temp file vs pipe:0)
or the cache-write (reject truncated uploads).

**PROD-DEPLOY TRAFFIC-PIN BUG (PR #120) — `/align/stream` 404'd in prod despite a green LIVE deploy.**
The aligner Cloud Run service PINS TRAFFIC BY REVISION NAME (deliberate: the tagged-preview deploys use
`--no-traffic`, so a name-pin stops a PR preview from stealing prod traffic). The footgun: a plain
`gcloud run deploy` does NOT override a name pin — it lands the new revision at **0% traffic** (log:
`revision [...] has been deployed and is serving 0 percent of traffic`). So every LIVE deploy created a
new revision that NEVER SERVED; prod stayed frozen on an old Phase-1 revision (`aligner-00002-25h`) that
has `/align` (batch worked) but not `/align/stream` (404 for everyone, silently masked by the batch
backstop). Diagnose via `gcloud run services describe aligner --format=json` → `spec.traffic` shows an
explicit `revisionName` pin (NOT `latestRevision:true`) ≠ `status.latestReadyRevisionName`. Terraform's
`google_cloud_run_v2_service` has NO `traffic` block + `ignore_changes=[…image]`, so a TF apply
(min_instances) creates its OWN revision too → duplicate revision numbers (two `00024`) from TF+gcloud
both deploying. Fix (`aligner.yml` LIVE job): capture the revision THIS deploy makes from the deploy
cmd's own output (`--format='value(status.latestCreatedRevisionName)'`, NOT a follow-up `describe` that
races the TF apply) then `update-traffic --to-revisions <new>=100`. One-time prod unblock = the same
`update-traffic` by hand (traffic cmds are human-gated/denied to the agent). Do NOT switch to
`--to-latest` — that lets the next `--no-traffic` tagged preview become "latest ready" and steal prod.

**Phase-2 perf gotchas (measured on this VM):**
- Resample MUST be per-segment, NOT full-buffer-per-emit. Re-resampling the whole growing
  24k buffer each emit is O(N²) and was the original "feed slower than realtime" bug. Fix:
  `StreamingAligner._resample_segment(lo24,hi24)` resamples only the 24k range each forward
  pass needs (+ sinc margin, lattice-aligned to step=src_rate/gcd) → O(N), seam-free for
  interior core frames. (AF.resample of a 51k slice = ~8ms.)
- Throughput is ~1.6–2.4× realtime here, NOT the PoC's claimed 5×. Sweet spot = ~5s emit
  segments (`STREAM_CHUNK_FRAMES=250`): 2s segments lose to per-forward-pass overhead, 20s+
  to wav2vec2 O(L²) attention. Still ahead of the 1× playhead; first ~4s of a paragraph ride
  the estimate (expected), the rest stream in ahead.
- The incremental `OnlineViterbi` DP is cheap (0.1ms/frame, peak retained window ~17–56 cols
  on real audio) — NOT a bottleneck. Don't micro-optimize it.
- BUG FIXED: the `final=True` tail emit could request frames up to `n_frames`, but the last
  sub-receptive-field segment yields fewer frames than asked (wav2vec2 ≈ N/320 − 1), so
  `emitted` never reached `ge` and the `while` loop SPUN FOREVER re-emitting a ~0.1s tail
  (looked like a 265s "finish() hang" / forced_align-slow red herring). Fix: `break` when
  `emitted < ge` (out of audio). With it, full feed+finish for a 53s clip = ~9s (5.7× RT).
- Heavy aligner tests are SLOW (model load ~70s + emit). Run them ALONE — CPU contention with
  npm/vitest/tsc 3×'d the wall time and looked like a perf regression. Torch-free
  `test_streaming_online.py` carries CI; pipeline/equality tests are local gates.
- VM disk is tight (~39G, fills at 99%): torch venv ~2.5G + torch cache 1.6G + node_modules
  ~1G. Clearing `~/.cache/{uv,pip,ms-playwright}` frees room; ENOSPC silently breaks npm
  install AND background-task output capture.
