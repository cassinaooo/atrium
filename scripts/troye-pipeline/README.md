# Troye pipeline — scanned PDF → side-by-side reading manifest

Turns the archive.org scan of Caxton's *Recuyell of the Historyes of Troye*
(1473–74) into the data behind `atriumreader.com/books/translations/historyes-of-troye`:
a diplomatic transcription + Brazilian Portuguese translation, paragraph-aligned,
with per-page scan images.

Stages (all idempotent, artifacts live OUTSIDE the repo in a work dir):

```bash
WORK=~/troye-work
mkdir -p $WORK
curl -L -o $WORK/troye.pdf "https://archive.org/download/bim_early-english-books-1475-1640_here-begynneth-the-volum_le-fvre-raoul_1475/bim_early-english-books-1475-1640_here-begynneth-the-volum_le-fvre-raoul_1475.pdf"

# 1. Split into single-page PDFs (the unit of every later stage)
node scripts/troye-pipeline/extract-pages.mjs --pdf $WORK/troye.pdf --pages 50 --out $WORK

# 2. Render page JPEGs for the "see the original" toggle (headless Chromium +
#    pdf.js — the scans are JPX/JBIG2, Node canvas stacks crash on them)
node scripts/troye-pipeline/render-images.mjs --work $WORK

# 3. Diplomatic OCR with Vertex Gemini 2.5 Pro (prompts/ocr.md + the owner's
#    human style sample). ~$0.05/page including thinking tokens.
node scripts/troye-pipeline/ocr.mjs --work $WORK

# 4. Correction pass — Claude Opus 4.8 subagents check each OCR page AGAINST
#    THE SCAN (Claude reads PDFs) and write $WORK/corrected/page-NNN.json.
#    Driven from a Claude Code session with prompts/correction.md.

# 5. Translation pass — Claude Opus 4.8 subagents translate corrected pages to
#    pt-BR and write $WORK/translated/page-NNN.json (prompts/translation.md).

# 6. Assemble the committed manifest (hard-fails on any page/paragraph drift)
node scripts/troye-pipeline/assemble.mjs --work $WORK
npx vitest run tests/unit/books.test.ts   # contract check on the result

# 7. Upload page images (bucket created by the operator; public read)
gcloud storage cp "$WORK/images/*.jpg" gs://<your-gcp-project>-book-page-images/historyes-of-troye/pages/

# ---- Listening (tap-to-listen player) stages ----

# 8. Speakable pass — Claude subagents normalize each ME paragraph for TTS
#    (prompts/speakable.md; ſ→s, þͤ→the, u/v modernized) → $WORK/speakable/,
#    then merge as per-paragraph `os` + publish audioBase:
node scripts/troye-pipeline/merge-speakable.mjs --work $WORK

# 9. Pre-render clips: Vertex gemini-3.1-flash-tts-preview (Orion) → PCM →
#    fMP4/AAC via the aligner's byte-identical encoder CLI. ~174 min of audio
#    for 91 paragraphs × 2 languages; ~$20 one-time.
node scripts/troye-pipeline/prerender-audio.mjs --work $WORK --concurrency 4

# 10. Sentence markers: LOCAL forced alignment (services/aligner venv — the
#     prod Cloud Run aligner only grants run.invoker to the Vercel runtime SA).
#     ME passes the quality gate (~30–110ms starts); pt FAILS the gate (the
#     acoustic model is English) and ships low-confidence BY OWNER DECISION.
cd services/aligner && PYTHONPATH=$PWD .venv/bin/python ../../scripts/troye-pipeline/align-clips.py --work $WORK

# 11. Upload clips + markers (never the .pcm intermediates)
gcloud storage cp "$WORK/audio/enm/*.m4a" "$WORK/audio/enm/*.markers.json" gs://<your-gcp-project>-book-page-images/historyes-of-troye/audio/enm/
gcloud storage cp "$WORK/audio/pt/*.m4a" "$WORK/audio/pt/*.markers.json" gs://<your-gcp-project>-book-page-images/historyes-of-troye/audio/pt/

# 12. Claim-flow passages (login prompt → Inbox): chapter-split the pt-BR text,
#     import via the bulk-import playbook, owner shares the List → claimUrl.
node scripts/troye-pipeline/build-claim-passages.mjs
```

## Operator notes (CORS — REQUIRED for playback)

The browser fetch()es clips/markers cross-origin (gapless MSE), so the bucket
needs GET CORS — `claude-vps` lacks `storage.buckets.update`:

```bash
echo '[{"origin":["*"],"method":["GET","HEAD"],"responseHeader":["Content-Type","Range","Content-Range"],"maxAgeSeconds":3600}]' > /tmp/cors.json
gcloud storage buckets update gs://<your-gcp-project>-book-page-images --cors-file=/tmp/cors.json
```

## Data contract

`content/books/historyes-of-troye.json` — see `src/lib/books.ts` for the
validated shape. Key points: pages are 1-based and consecutive; every non-blank
page has ≥1 paragraph; each paragraph pairs the diplomatic original (`o`) with
its translation (`t`); `cont: true` marks a paragraph continuing from the
previous page; `imageBase` + `image` locate the public page scan.

## Operator notes (GCS)

The bucket `gs://<your-gcp-project>-book-page-images` was created by the
operator (the `claude-vps` service account cannot create buckets). It has
public object read (`allUsers` → `roles/storage.objectViewer`) and the service
account can write objects. `gcloud storage rm` is deny-listed on the VM —
object deletion is an operator action.

## Model notes (September 2026)

- OCR: `gemini-2.5-pro` is the most powerful Gemini served to this project on
  Vertex (`gemini-3-*` 404s). A full page is ~1.3k document tokens.
- Correction/translation: Claude **Opus 4.8** subagents (the requested
  "Opus 5" does not exist; Opus 4.8 is the current Opus, Fable 5 the tier above).
- Typical Gemini OCR failure modes are listed in `prompts/correction.md` —
  they're systematic (tironian et, þ/y, ſ/f, dropped macrons), which is exactly
  why the correction pass exists.
