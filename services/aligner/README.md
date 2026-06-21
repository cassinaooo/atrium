# Forced-alignment service (`services/aligner/`)

Aligns a known transcript to its generated Gemini-TTS audio to produce real
per-word / per-sentence timestamps (~16 ms) for the reading view's highlight +
tap-to-seek, replacing the ~0.7 s text-only estimate. **Self-contained Python;
deliberately OUT of the Node toolchain** (no package.json/eslint/tsc/playwright —
`services/` is excluded from all of them). Canonical design:
`prototypes/forced-alignment/ALIGNMENT_SERVICE_SPEC.md`.

## What it does (Phase 1 — batch)

`POST /align { audio_key, speech_text, sentence_offsets, snippet_id?, seg? }`:
1. fetch `{audio_key}.m4a` from the `snippet-audio` Supabase bucket,
2. decode → 16 kHz mono (ffmpeg; **not** `torchaudio.load` — needs TorchCodec),
3. force-align with int8 `WAV2VEC2_ASR_BASE_960H` (MIT — **not** MMS_FA, CC-BY-NC),
4. fold words → sentences using the **passed `sentence_offsets`** (never re-derive
   sentences in Python — spec §8),
5. write `{audio_key}.align.v{N}.{offsets_tag}.json`, fire `alignment_ready` row(s),
6. return a summary. **Idempotent** (skips if the object exists unless `force`).

**Incremental when a client is waiting.** With `snippet_id`+`seg` (the read-through
fires `/align` on a client miss), step 3 runs through the **same incremental
`StreamingAligner` that `/align/stream` uses**, fed from the decoded m4a — so
per-sentence `alignment_ready` rows stream out PROGRESSIVELY (`done=false` … then the
final `done=true` + object) and the client upgrades each sentence mid-paragraph instead
of waiting for the whole alignment. Without a waiting client (`--backfill` / warm), it's
the faster offline full-pass (one object, no rows). Both write the **identical**
content-addressed object, so a key aligned by either path is interchangeable. The two
inputs (live tee PCM vs decoded m4a) are the only difference — tagged `source` in the
logs: the client-facing batch path logs `align.stream_done source=stored`, the offline
path logs `align.done`.

`POST /align/batch` / `python -m aligner.service --backfill` warms the cache for
existing audio keys (uses the `{key}.align.src.json` manifest written on first
align, so it never re-segments).

Output schema (`{key}.align.v{V}.{offsets_tag}.json` — pinned to the aligner version
AND the sentence partition, so a re-chunk re-aligns; see config.offsets_tag): `{
aligner_version, audio_sec, sentences:
[{i,start,end,score}], words:[{w,start,end,score}], quality:{ok,
low_conf_from_index, mean_score, span_coverage} }`. The confidence gate flags
TTS tail-truncation (audio ≠ text) so the client falls back to the estimate for
the bad span.

## Auth / secrets

- **Invocation:** Cloud Run IAM. Deployed `--no-allow-unauthenticated`; Vercel
  calls with a Google ID token (the runtime SA holds `run.invoker`). No shared
  secret; the app verifies nothing — Cloud Run's front end already did.
- **Supabase:** `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` from env (operator loads
  the key into Secret Manager → Cloud Run). The key is **never logged**; audio
  bytes are never logged either.
- **Telemetry:** `SENTRY_DSN` (+ `SENTRY_ENVIRONMENT`, default `production`) opt in
  to Sentry errors + structured logs (`telemetry.py`), tagged `service=aligner`.
  No DSN ⇒ pure stdout JSON logs (still in Cloud Run logs). PII (transcript text in
  the `align.done` / `align.stream_done` preview) is logged for now and will be pruned
  post-MVP.

## Local development

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-torch.txt --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements-dev.txt

# Tests. The audio-dependent gates need a fixture (real Gemini-TTS clip);
# generate it via Vertex (uses your gcloud identity, NOT prod Supabase):
python -m bench.make_fixture --sentences 5
pytest                       # all gates
pytest tests/test_normalize.py tests/test_fold.py tests/test_confidence.py   # torch-free, no fixture
```

### Measured gates (on the fixture)

| gate | result |
|---|---|
| accuracy: median sentence-start error vs RMS pauses | **~37 ms** (gate <120 ms; target ~16 ms) |
| chunked emission (100 ms overlap) == full pass | median **0 ms**, 0 words >50 ms |
| online Viterbi commit (200 ms lag) == offline | **0** token mismatches |
| RTF (int8, paragraph length) | **~5×** |

## Deploy

Docker image (weights baked) → Artifact Registry → Cloud Run, provisioned by the
terraform module in `terraform/aligner.tf` (gated `enable_aligner`, operator runs
the first privileged apply) and redeployed by `.github/workflows/aligner.yml`.
