---
name: project-troye-book-reader
description: Public side-by-side book reader (/books/…) + the scanned-PDF → transcription/translation pipeline; model availability, GCS bucket, and routing facts future workers need
metadata:
  type: project
---

**What it is.** `atriumreader.com/books/translations/historyes-of-troye` — Caxton's
*Recuyell of the Historyes of Troye* (c. 1473–74, first 50 scan pages): diplomatic
Middle English transcription beside a pt-BR translation, per-page toggle to the
original scan. Built Sep 2026 on branch feat/books-troye-reader.

**Routing facts (verified):**
- `atrm.app` 308-redirects EVERY path to `atriumreader.com` at the domain level
  (outside the repo). "Host on atrm.app/X" really means atriumreader.com/X.
- Next REJECTS same-app rewrites from outside the basePath ("invalid external
  rewrite") — apex paths into /app must be REDIRECTS (like /privacy) or
  absolute-URL proxies (like the landing). /books/:path* is a 308 redirect.
- Anonymous access needs BOTH: no `auth()` in the page AND the path allowlisted
  in `src/lib/attribution.ts` (`PUBLIC_PREFIXES` — the proxy login-redirects
  everything else; DISABLE_AUTH masks this locally, so test signed-out with curl).

**Pipeline** (`scripts/troye-pipeline/`, work dir outside repo): pdf-lib page
split → Playwright+pdf.js page JPEGs (the scan is JPX+JBIG2; @napi-rs/canvas
double-frees on it — render in Chromium) → Gemini 2.5 Pro diplomatic OCR
(~modest per-page cost, ~1.3k doc-tokens/page) → Opus 4.8 correction subagents reading
the page PDFs → Opus 4.8 translation subagents → assemble.mjs →
`content/books/historyes-of-troye.json` (validated by `src/lib/books.ts` +
tests/unit/books.test.ts).

**OCR truths:** gemini-2.5-pro misreads Caxton's flourished final d as "dy"
("and"→"andy" everywhere), tironian et, þ/y, ſ/f, drops macrons — the
correction pass is load-bearing, not cosmetic. Set maxOutputTokens ≥8k
(thinking eats small budgets → MAX_TOKENS with 45 visible tokens). Vertex
tokens from `gcloud auth print-access-token` expire ~1h — long OCR runs must
refresh or retry (3 pages 401'd on the first run).

**Model availability (Sep 2026, this box):** Vertex serves gemini-2.5-pro/flash
only (gemini-3* 404). "Opus 5" doesn't exist — owner accepted Opus 4.8 for
translation. Opus subagents hit a burst/session limit after ~3 concurrent heavy
agents (recovered in ~15 min; probe with a tiny agent before relaunching).

**Images:** public GCS bucket `gs://<gcp-project>-book-page-images`
(operator-created; worker-vm SA can WRITE objects but cannot create buckets or
`rm`). Page JPEGs at `historyes-of-troye/pages/page-NNN.jpg`, ~13MB/50 pages,
1400px q0.72. `imageBase` in the manifest points there.

**Transcription style** (owner's sample, committed at
`scripts/troye-pipeline/prompts/style-sample.txt`): preserve spelling, ſ/þͤ/ꝑ/
macrons, virgules; join line-broken words (never emit `⸗` — validator rejects);
omit signatures/catchwords; `[CONT]`/cont:true for pages starting mid-sentence;
frontispiece pages blank:true. Translation: modern literary pt-BR, names in
standard PT form (Saturno, Titã, Licaão…), abbreviations expanded, virgules →
modern punctuation, 1:1 paragraph mapping.

**Player (PR 2, Sep 2026):** tap-to-listen with pre-rendered clips
(gemini-3.1-flash-tts-preview, Orion) from the same public bucket under
`…/audio/{enm,pt}/pNNN-K.m4a` + `.markers.json`. EMPIRICAL alignment finding:
diplomatic ME (speakable-normalized) PASSES the aligner's prod quality gate
(30–110ms starts, wav2vec2 treats it as odd English); **pt-BR FAILS the
confidence gate** (English acoustic model) — owner chose to ship low-conf pt
markers anyway; `books-audio.ts` uses markers regardless of quality.ok. ME
display ranges are PROPORTIONAL (markers index the speakable text, not the
diplomatic display — þͤ→the shifts offsets). Gotchas: bucket needs GET **CORS**
for the MSE fetch (operator: storage.buckets.update); the prod aligner Cloud
Run only grants run.invoker to reader-app-runtime (Google-404s everyone else —
run alignment LOCALLY via services/aligner venv, uv-installed); Playwright
page.route does NOT intercept SW fetches — stub navigator.serviceWorker.register
(never delete the container: layout effects touch it); Opus subagents hit a
burst session-limit at ~3 concurrent heavy agents (recovers in ~15min, probe
with a tiny agent). Player semantics: mount-on-tap, close = in-memory flag
(NOT sessionStorage — reload must re-arm), login prompt once after 2 ended
clips (claim flow: bulk-import chapters → owner Shares list → /i/<short> in
manifest claimUrl).
