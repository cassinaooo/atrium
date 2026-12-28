---
name: project-forced-alignment
description: Forced-alignment timestamps for the reading view — Phase 1 service + integration (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 603ec745-e012-49d3-a986-f84bbd034255
---

**STATUS: Phase 1 MERGED to main 2026-06-19** (PR #112 base + the #113/#114 follow-ups
below — offsets-tagged alignment cache, no-store align response, tagged-URL token
audience, warm-pairing). Live prod aligner + app deployed on merge; pr114 preview
revision retired. **Phase 2 (streaming aligner) is the next PR** (kickoff prompt
written; see spec §4 + streaming.py).

PR #112 (branch `feature/forced-alignment`) ships **Phase 1** of forced-alignment:
real ~16 ms per-sentence timestamps replace the ~0.7 s char-weight estimate for
highlight + tap-to-seek, by aligning the known transcript to the generated
Gemini-TTS audio. Estimate stays the instant floor; alignment is a cached,
content-addressed, feature-flagged upgrade. Canonical design:
`prototypes/forced-alignment/ALIGNMENT_SERVICE_SPEC.md`. **Phase 2 (streaming
aligner) is the planned follow-up PR.**

**Service** `services/aligner/` — self-contained Python, **out of the Node toolchain**
(excluded in eslint/tsconfig; own pytest CI in `aligner.yml`). int8
`WAV2VEC2_ASR_BASE_960H` (MIT — **never `MMS_FA`, it's CC-BY-NC**) +
`torchaudio.functional.forced_align`. `POST /align` idempotent + `/align/batch` +
`--backfill`. Reads `SUPABASE_SERVICE_KEY`/`SUPABASE_URL` from env; never logs the
key or audio bytes.

**Key design decision — single-source segmentation (user-chosen over a count-guard):**
`src/lib/sentence-segmentation.ts` `planSegment(speechText)` computes the sentence
partition ONCE server-side and emits BOTH the aligner's char `offsets` AND the
client's per-sentence `wordCounts`. `wrap-sentences.ts` was rewritten to be
**word-count-driven** (a global DOM word-walk; word counts are substrate-independent,
so no char-offset mapping between spoken text and rendered DOM) — so spans ↔ aligned
timestamps can't drift and there's no runtime count-guard. `alignment-weights.ts`
converts an alignment → per-sentence DURATION weights so the existing
highlight/scrubber/seek consumers use real times unchanged; `low_conf_from_index`
falls back to the estimate for a flagged (truncated) tail. See [[project-sentence-highlight]].

**Gotchas:**
- `torchaudio.load` needs TorchCodec in 2.11 and crashes without it → decode m4a→16k
  with **ffmpeg** (soundfile can't read AAC). Service Dockerfile installs ffmpeg.
- **Realtime under the app's non-Supabase (NextAuth) auth doesn't deliver**: the
  browser anon connection can't satisfy the owner-scoped RLS on `alignment_ready`,
  so the **bounded-retry refetch in `useAlignment` is the real delivery**; the
  Realtime subscription is wired and lights up free once a Supabase-JWT mint exists.
- Number normalization is plain **cardinal** num2words (ported from the PoC, what was
  validated against audio) — NOT year-style "nineteen sixty-two".
- `services/aligner/tests/conftest.py` must **lazy-import torch/soundfile inside the
  fixture** — the torch-free CI job installs neither, and conftest loads for all tests.

**Infra is authored but NOT applied (operator runs the first privileged apply):**
`terraform/app/aligner.tf` is gated behind `enable_aligner` (default false) so the
auto-apply `terraform.yml` stays green; `aligner.yml`'s deploy is gated behind the
repo variable `ALIGNER_DEPLOY_ENABLED`. Runtime SA `reader-app-runtime` both runs
the service AND is the SA Vercel invokes with (ID-token path). See the PR's operator
checklist. Mirrors the `enable_push` gating pattern in [[project-share-notifications]].

**Telemetry (full visibility, requested):** client via the Sentry seam
(`telemetry.ts`) — new `TelemetryEvent`s `align.fetch/hit/miss/exhausted/realtime/
applied` (props are indices/counts/timings/quality, **no transcript text**);
`align.applied` (mode=`aligned`|`partial`|`estimate`, fired once/paragraph in
SnippetView) is the "did the upgrade take effect" signal; `captureError` on a thrown
fetch. Server via `logger`→Vercel: `align.hit`, `align.miss_enqueued`, `align.requested`/
`align.request_dispatched` (the 4s enqueue timeout is EXPECTED, logged at info).
**Python service** has its OWN Sentry seam (`services/aligner/aligner/telemetry.py`,
mirrors the TS one): `log(event, **fields)` → stdout JSON + `sentry_sdk.logger.info`
(structured logs) when `SENTRY_DSN` set; `capture()` for handled errors (FastAPI
integration auto-captures unhandled). sentry-sdk 2.63 API: `from sentry_sdk import
logger` + `_experiments={"enable_logs": True}`, NOT `init(enable_logs=...)`.
**GOTCHA (PR #113):** Sentry log ATTRIBUTES must be PRIMITIVES — one non-primitive
(a list/dict, e.g. the `preview`) or `None` (e.g. `low_conf_from_index`) kwarg makes
the WHOLE event's attributes non-queryable in Sentry (message/timestamp/environment
still show). `telemetry._sentry_attrs` sanitizes the Sentry call (drop None, JSON-
stringify non-primitives); stdout keeps the full payload. Also `set_tag` does NOT tag
LOGS (so `service:aligner` won't filter logs — it's a scope tag for errors/spans).
Verify attribute queries in the Sentry MCP `logs` dataset (org `<sentry-org>`). Events:
`aligner.startup`, `align.done` (with a PII per-sentence {i,start,text} preview),
`align.rejected` (422, expected — logged not captured), `align.failed` (500, captured),
`backfill.*`, `align.ready_inserted`. terraform mounts `SENTRY_DSN` (reuses the app's
existing SM secret, no new secret) + `SENTRY_ENVIRONMENT` into Cloud Run via
secret_key_ref + runtime-SA accessor (gated on enable_aligner). **PII logging is OK
for the MVP** (per user) — prune later; mirrors the existing `seek.highlight` TEMP-PII.

**Sentry topology = ONE shared project** (per user, MVP): browser + Next-server +
aligner all use the existing `SENTRY_DSN`, tagged by `service`/`environment`. **End-
to-end distributed tracing is wired**: aligner `traces_sample_rate` on (FastAPI
integration continues an incoming trace); `aligner-client.ts` forwards `sentry-trace`
/`baggage` via `getTraceData()` on the gaxios/ID-token call (Sentry's auto fetch
instrumentation doesn't cover that client). A continued trace honors the head's
(Next, 10%) sampling. Caveat: align is fire-and-forget (4s timeout), so the hop
covers the enqueue and the compute is the aligner's continuation span.

**Environments/previews + Cloud Run:** there's ONE Vercel project (UI+API = the same
Next app); previews already use PROD Supabase + bucket. The aligner is NOT per-branch
— ONE shared prod aligner serves prod + all Next-only previews (safe: stateless +
content-addressed on the shared bucket; preview's runtime SA holds run.invoker).
Only an aligner-CODE branch needs its own: `aligner.yml` `deploy-tagged` deploys a
`--tag pr<N> --no-traffic` Cloud Run revision AND **auto-wires it** (PR #115) — sets a
**branch-scoped Vercel `ALIGNER_URL`** so that branch's previews hit its own revision
automatically (prod/other previews keep the live URL; effect on the branch's NEXT
preview build since Vercel snapshots env at build); `aligner-cleanup.yml` removes the
branch env var on PR close. `ALIGNER_VERSION` shields prod data.
**Teardown:** Cloud Run has NO TTL for tags/revisions, so `aligner-cleanup.yml`
(on PR close) removes the `pr<N>` tag + deletes its revision (stay under the
1000-revisions/service cap; idle revisions are free via scale-to-zero). AR images
(`:${SHA}` per deploy) are pruned by a terraform `cleanup_policies` on the repo
(KEEP 10 most-recent, DELETE >30d). **Operator verification is logs-only** (the Cloud Run service is
IAM-gated `--no-allow-unauthenticated`, so it can't be curled from this VM — verify
through the app + Cloud Run/Vercel logs). **No backfill needed** — eager-warm fires
on TTS cache-hit too, so existing audio aligns lazily on replay.

**Local dev on this VM:** no pip/ffmpeg/torch preinstalled — bootstrap pip via
`get-pip.py`, install torch from the CPU wheel index. The venv
(`/home/claude/aligner-venv`) and the Vertex-synth test fixture
(`/home/claude/aligner-fixtures`) are kept OUTSIDE the repo (see
[[feedback-no-scratch-in-repo]]). Measured gates: accuracy median ~37 ms (gate
<120 ms; cruder RMS reference than the PoC's 16 ms), chunked==full, Viterbi==offline
0 mismatch, RTF ~5. Docker builds (weight-bake only hit the VM disk cap here).

## §23 highlight drift — FIXED (PR #113 / `align/observability-fixes`)
Clicking a sentence highlighted from the PREVIOUS sentence's last word to one short
of its own (off-by-one span shift). Root cause: `wrapSentencesByCounts` tokenized
PER TEXT NODE, so an inline element + adjacent punctuation — e.g. a link
`…Council</a>,` — counted "Council" and "," as TWO words while `planSegment` (flat
spoken text) counts "Council," as ONE → every later chunk's span shifts −1. Fix
(wrap-sentences.ts): a word CONTINUES across adjacent text nodes when there's no
whitespace between them (`wordOpen`), but RESETS at block boundaries (`BLOCK_TAGS`,
since the spoken text has `\n` there). Diagnosed via prod Sentry `align.done`
`preview` (the §23 chunk split) — see [[reference-sentry-logs]].

## `planReading()` — SHIPPED (PR #114 / `align/plan-reading`, stacked on #113)
Collapsed the two segmentation passes (`segmentMarkdown` marked-blocks + `planSegment`
newline-blocks, which had to agree) into ONE `planReading(markdown)` →
`[{raw, spoken, offsets, wordCounts, weights}]` (`src/lib/plan-reading.ts`; deleted
markdown-segments.ts + sentence-segmentation.ts). **Segment = paragraph** (`\n\n`
split, NO short-segment merge), **chunk = sentence** (sub-floor merged via
chunkRanges). Over-long guard is now a **SPLIT** (paragraph >180s → split at chunk
boundaries; split pieces render from their plain-text slice). Eliminated `marked.lexer`,
the "drop non-spoken block" filter, and `TINY_BLOCK_SECONDS` (both copies) — all
subsumed. Kept `markdownToSpeakableText` (= `segment.spoken`; TTS input == aligner
transcript) and the wrap-sentences word-count mapping. **Cache impact:** segment
grouping changed → audio/alignment keys change → re-synth on demand (self-heals).
Consumers (page, tts+align routes, SnippetView refine preview) call `planReading`.

## Alignment cache MUST key on the sentence partition, not just audio (PR #114, 2026-06-19)
**Bug:** a re-chunk that leaves the spoken text unchanged (e.g. the 3s coalesce-floor
change splitting sentences the old 10s floor merged) gives the SAME `audio_key`
(keyed on spoken text only) AND the same `ALIGNER_VERSION` → the align route served
the STALE alignment folded by the OLD `sentence_offsets`. Client wraps the NEW
sentence count → `alignedWeights`' guard (`sents.length !== n`) returns null →
paragraph SILENTLY drops to the char estimate (~1-2s drift). Diagnosed on the
encyclical's paragraph 11 / seg 10 ("8. The Book of Nehemiah…") via prod Sentry
`align.done` previews: pre-#114 it folded as 6 chunks with ~5-6s sentences merged;
the 3s floor splits them → count mismatch vs the cached 6-sentence alignment.
**Fix:** alignment is a function of (audio, sentence_offsets, aligner internals) but
the key captured only (audio_key, ALIGNER_VERSION). Fold a short content hash of the
offsets into the ALIGNMENT object key ONLY: `{audio_key}.align.v{V}.{offsetsTag}.json`.
Audio cache (spoken-text keyed) is UNTOUCHED → no re-synth; a chunking change misses
precisely the affected paragraphs' alignment and re-aligns lazily on read (no
backfill). Content-addressed → any future chunking tweak busts automatically, no
version-bump discipline. **Cross-language contract:** `offsetsTag` (TS,
src/lib/alignment.ts) == `offsets_tag` (Python, config.py) byte-for-byte —
comma-joined decimal ints → sha256 → first 12 hex — pinned by a shared test vector
(`[0,100,250]` → `a0e61c96b517`) asserted in BOTH tests/unit/alignment-key.test.ts and
services/aligner/tests/test_config.py (added to the torch-free CI set). Backfill reads
the manifest BEFORE the exists-check (it needs the offsets for the tag). RULE: a
content-addressed cache key must include EVERY input the output depends on — the
aligner's output depends on offsets, so the alignment key must too. **GOTCHA reading
align.done previews:** `seg` in the log is the segmentation index of the build that
COMPUTED it; it drifts between deploys (same text → different seg#). Anchor on the
TEXT, not the seg number. Sentry truncates string attrs (the `/sentry-logs` script
caps display at 240 chars — bump locally to read a full multi-sentence preview).
Also noted, NOT fixed (user's call, edge case): `Intl.Segmenter` splits "(cf. | Neh
1–2)" across two chunks ("cf." read as a sentence terminator).

## GOTCHA — Cloud Run TAG URL rejects an ID token whose audience is the tag URL (2026-06-19)
The branch-preview aligner is invoked at a Cloud Run TAG URL
(`https://<tag>---<svc>-<hash>.<region>.run.app`, set as the branch ALIGNER_URL by
deploy-tagged). `aligner-client.ts` minted the ID token with `audience = ALIGNER_URL`
= the tag URL → Cloud Run rejects it: **"The request was not authorized to invoke this
service. The access token could not be verified."** (an AUTHENTICATION failure, not
IAM/permission). The audience MUST be the service's ROOT URL; the request itself still
targets the tag URL (that's what routes to the no-traffic tagged revision). Fix:
`tokenAudience(base)` strips the `<tag>---` host prefix for the audience only
(`base.replace(/^(https?:\/\/)[^./]*---/, "$1")`); prod root URLs have no `---` so it's
a no-op (prod was always fine). Symptom trail: app `align.miss`→`exhausted`, ZERO
`align.done` env=preview, the pr<N> container DID cold-start (`aligner.startup`) but no
align ran — the auth 401s are visible ONLY in the Cloud Run container logs, NOT Sentry:
`gcloud logging read 'resource.type="cloud_run_revision" AND
resource.labels.service_name="aligner"' --freshness 15m` → the "could not be verified"
lines. RULE: for Cloud-Run-to-Cloud-Run (or Vercel→Cloud Run) ID-token auth, the token
audience is the SERVICE ROOT URL even when calling a tag/custom URL.

## GOTCHA — the align RESPONSE was browser-cached immutable on a non-content-addressed URL (2026-06-19)
Twin of the object-key bug, on the CLIENT. The align route returned 200 with
`Cache-Control: immutable, max-age=1y`, but its URL is `/api/snippets/[id]/align?seg=N`
— NOT content-addressed. After a re-chunk (same spoken text, new offsets → new server
object key via offsetsTag, but SAME URL), a browser holding the cached 200 kept
serving the STALE alignment across reloads/deploys; the re-chunk was invisible and the
paragraph stayed on the estimate. Fixed → `private, no-store` (the useAlignment hook's
`got` set already caches per session in memory, and the server object cache means the
aligner never re-runs, so the only cost is a cheap small-JSON re-fetch on reload).
RULE: only mark a response immutable if its URL changes when its body can
— `/align?seg=N`'s body changes on a re-chunk, so it must not be immutable.
HOW IT PRESENTED (diagnostic trail worth reusing): app `align.hit` kept returning the
IDENTICAL stale object (same audio_sec/n_sentences) with `align.applied mode=estimate`
and ZERO `align.done` env=preview. `align.hit ms≈41` (a real server round-trip, NOT a
~0ms browser-cache read) proved the request reached a SERVER — but one running OLD
route code (untagged key) → the user was pinned to a FROZEN old preview deployment /
PWA origin (see the auto-wire-race note below). Per-deploy Vercel preview URLs + an
installed PWA pin to the origin they were opened from; the STABLE auto-updating URL is
the branch git-alias `reader-app-git-<branch-slug>-<team>.vercel.app`. So "stale
alignment that survives a rebuild" = check (a) which ORIGIN the client loaded (branch
alias vs frozen per-deploy/PWA), and (b) browser HTTP cache on the align URL.

## GOTCHA — auto-wire race: an aligner-CODE branch's preview needs a SECOND build (2026-06-19)
When a branch changes BOTH the app AND services/aligner/** (e.g. the offsets_tag fix),
the offsets_tag change only works on preview if the preview app AND the aligner it
talks to are BOTH the new code. But `aligner.yml` deploy-tagged sets the branch-scoped
Vercel `ALIGNER_URL` (→ the pr<N> revision) only AFTER it builds+pushes+deploys the
image (observed ~7 min), while the Vercel preview build for the SAME push starts
immediately and SNAPSHOTS env at build time. So the push-N preview build still points
at the PROD (old) aligner; the wire takes effect on push-N+1's build. Symptom (read
from Sentry): app `align.applied mode=estimate` despite an `align.hit`, the hit's
`audio_sec`/`n_sentences` matching a STALE pre-fix object, and ZERO `align.done`
env=preview (the pr<N> revision never gets hit). FIX to validate: after deploy-tagged
has wired the URL (check the run's "branch-scoped ALIGNER_URL set for…" log), push a
NO-OP commit that does NOT touch services/aligner/** (so aligner.yml doesn't re-run /
re-race) → the fresh Vercel build snapshots the now-set ALIGNER_URL → app-new +
pr<N>-aligner-new together. Also HARD-RELOAD / reinstall the PWA (a cached standalone
build keeps serving the old bundle). Verify success by `align.done` appearing under
env=preview + app `align.applied mode=aligned`. POSSIBLE follow-up: make deploy-tagged
force a Vercel redeploy after wiring (or set the env var before the build) so the first
push doesn't need a manual second build. Confirm the pr<N> revision exists:
`gcloud run services describe aligner --region us-central1 --format=json` → traffic[]
with tag=pr<N>, pct=None (no-traffic), url=https://pr<N>---aligner-….run.app.

## Warm alignment for tapped + warm-ahead segments (PR #114, 2026-06-19)
`useAlignment` now takes `segments: number[]` (active + `ALIGN_WARM_AHEAD=2` +
the pending-seek target) instead of a single `activeSegment`, so a cold
cross-paragraph TAP starts its align poll at tap time. **Design decision (user
asked stagger-vs-streaming):** a fixed ~1s play-stagger CANNOT land a cold
middle-of-segment tap on real timestamps — batch alignment is structurally gated
behind FULL synthesis + cache write (the aligner DOWNLOADS the finished clip from
Storage by its audio_key), so it always trails first-audio by full-synth + align
(RTF~5) ≫ 1s for a long clip; a stagger is too short for cold AND pure latency on
the ~95% warm/cache-hit taps that already land right. Instead: warm the segment's
align poll at tap time so the bounded retry ladder climbs DURING the multi-second
buffering wait a cold far seek already incurs — the deferred resolver reads
alignment-derived weights (`weightsBySegment` = `alignedWeights(s.weights,a) ??
s.weights`), so when alignment lands inside that wait the playhead lands on real
times FOR FREE, no artificial delay; the highlight self-corrects regardless. NEVER
re-seek a playing clip after alignment arrives (audible jump) — only the highlight
self-corrects. **Exact cold middle-of-segment PLAYHEAD landing genuinely needs
Phase 2 streaming alignment** (only it emits sentence k's timestamp on the
buffering timescale, removing the full-synth-first barrier); batch is always-too-
late for cold, by construction. See [[project-sentence-highlight]] round 14.

## PLANNED follow-ups (not yet built)
- **Duration-based warm-ahead.** Replace fixed `WARM_AHEAD=3` clips with warming the
  next **~180s of ESTIMATED audio** (from text length): fixed count gives wildly
  variable time-lead once segments are many small paragraphs; duration-based keeps a
  consistent buffer head-room. (Warm-ahead already overlaps synth+align with playback,
  so per-clip TTFA is hidden except the first/cold-tap.) See [[project-audio-player]].
