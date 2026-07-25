---
name: vertex-tts
description: "Gemini 3.1 Flash TTS via Vertex AI — endpoint, PCM→AAC/fragmented-MP4 (was MP3; see UPDATE), voices, Supabase-Storage cache, streaming on cache miss, hot-token/timing, and the Secret-Manager→terraform→Vercel credential path. Powers the snippet Play button."
metadata:
  node_type: memory
  type: reference
---

Snippet text-to-speech (PR #39, merged) uses **Gemini 3.1 Flash TTS** through
Vertex AI `generateContent`. Code: `src/lib/tts.ts`, route
`src/app/api/snippets/[id]/tts/route.ts`.

- Model: `gemini-3.1-flash-tts-preview`
- Endpoint: `https://us-central1-aiplatform.googleapis.com/v1/projects/reader-app-496702/locations/us-central1/publishers/google/models/gemini-3.1-flash-tts-preview:generateContent`
- Request: `generationConfig.responseModalities:["AUDIO"]` +
  `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`.
- **Output is RAW PCM** — `audio/l16; rate=24000; channels=1` (s16le/mono),
  base64 in `candidates[0].content.parts[0].inlineData.data`.

**[SUPERSEDED — now AAC/fragmented-MP4, see the UPDATE at the bottom; the WAV/4.5 MB-cap rationale still holds, only the codec changed.]** **Encode to MP3, NOT WAV — Vercel caps function responses at 4.5 MB.** WAV is
uncompressed (~48 KB/s), so audio past ~90s exceeds the cap and 413s *in
production while passing locally* (same deploy-only trap as the jsdom rule in
AGENTS.md). We encode PCM→MP3 with **lamejs** (`@breezystack/lamejs`, pure JS —
no ffmpeg/native dep) at 48 kbps mono ≈ 6 KB/s → ~12 min fits the cap (covers
the ~1500-word "long snippet"). `pcmToMp3` copies into a 2-byte-aligned buffer
before the Int16 view (pooled `Buffer.from(base64)` can have an odd byteOffset).
Route returns `audio/mpeg` with `maxDuration = 60` (long synth+encode > default
function timeout). Tune `MP3_BITRATE_KBPS` for quality vs size.

**Voices: Orion works, "Glow" 500s on Vertex.** The user wanted `Glow`; it
returns a reproducible HTTP 500 INTERNAL on this Vertex endpoint (tested 3×),
while `Orion` returns 200 cleanly. `DEFAULT_VOICE` is `Orion` — one constant to
swap if Glow ever gets served here. (The Gemini *Developer API* voice set
differs from what Vertex serves.)

**Credential path (deployed) = Secret Manager → terraform → Vercel env var, no
manual step.** The runtime SA `reader-app-runtime` (has `roles/aiplatform.user`
— confirmed by a live 200) has its JSON key stored in Secret Manager secret
`GOOGLE_APPLICATION_CREDENTIALS_JSON` (project `reader-app-496702`). `terraform/`
reads it via a `google_secret_manager_secret_version` data source and writes it
to the Vercel env var of the same name (prod+preview, sensitive). The route reads
the **raw JSON** (not base64, not a file path) from
`GOOGLE_APPLICATION_CREDENTIALS_JSON` and passes it straight to `GoogleAuth`.
**Locally**, that env var is unset and `GoogleAuth` falls back to the VM's gcloud
ADC (`claude-vps`, same identity as [[vertex-ai-gemini]]). Optional overrides:
`VERTEX_PROJECT_ID`, `VERTEX_LOCATION`. The terraform state bucket
(`reader-app-496702-app-tfstate`) is restricted to the CI SA — `claude-vps`
can't `plan` against it, so terraform changes are verified via `validate` + an
isolated data-source read and the real `plan` runs in CI.

**Caching (PR #43) — content-addressed, in Supabase Storage.** Generated MP3s
live in a private bucket `snippet-audio` (created by a migration), keyed by
`sha256(model + voice + spokenText)` — `src/lib/audio-cache.ts`. Cache hit ⇒
serve the stored MP3 buffered (skip Gemini); miss ⇒ generate + store. The hash
IS the key, so editing a snippet ⇒ new key ⇒ regenerate (no stale audio, no
invalidation bookkeeping, no `snippets` schema change). Storage uses the
existing `SUPABASE_SECRET_KEY` (service role, bypasses RLS) — no new credential.

**Browser cache (PR #47) — instant replays, content-addressed URL.** A storage
hit still cost the MP3 download (~0.5-1s, `ms_cache_get`). So the view page
computes `audioVersionForSnippet(snippet)` = `sha256(model+voice+spokenText)`
(via shared `spokenTextForSnippet`, used by the route too so the token always
matches the cache key) and the Play button requests `/tts?v=<hash>`. The route
serves `Cache-Control: private, max-age=31536000, immutable`, so the browser
caches replays and serves them with ZERO network (sub-100ms, confirmed in prod
— and INVISIBLE in server logs, which is the point: a working browser-cache hit
produces no `snippet.tts` line at all). Editing => new spoken text => new hash
=> new URL => auto-bust. `DEFAULT_VOICE`/`TTS_MODEL` live in `tts-config.ts` so
this hash path doesn't pull google-auth-library. Net latency tiers: browser
cache → Supabase Storage → Gemini stream.

**Streaming on cache miss (PR #45) — ~1s to first sound.** Buffered
`generateContent` made the user wait ~13s for the whole clip. The miss path now
uses **`streamGenerateContent?alt=sse`** (`streamSpeechMp3`): incremental PCM
chunks feed one stateful lamejs encoder → MP3 frames into a `ReadableStream`
(`Transfer-Encoding: chunked`). Verified: the model emits the first chunk in
~1s and generates **~3.5× faster than real time**, so progressive playback never
underruns. Auth/token is resolved up front so a credential failure still 500s;
errors *mid-stream* can't change the sent 200 → they surface as an `<audio>`
error (same error UI). `onComplete` tees the full buffer into the cache, awaited
inside the stream lifecycle so the write lands before the serverless function
freezes. `maxDuration` raised to 300 (Pro; Hobby caps at 60). Buffered
`synthesizeSpeech` is kept for non-streaming callers (e.g. a future prefetch
warmer). NOTE: Next **dev** buffers the stream (TTFB looks like full time) — only
trust streaming TTFB on a warm route / prod.

**Hot auth token + timing (PR #44).** `GoogleAuth` is memoized at module scope
(lazy) so warm invocations reuse google-auth-library's cached token — saved a
~1.9s token mint locally on the 2nd call. (Supabase `createClient` is a static
API key, nothing to keep hot — left per-request.) The route logs a per-stage
breakdown on the `snippet.tts` line (`ms_token`/`ms_ttfa`/`ms_gen`/`ms_total`,
`cached`, `streamed`), read via `vercel logs <url> --json | jq`.

Markdown is flattened to plain spoken text first via `src/lib/speakable-text.ts`
(marked + regex, jsdom-free, isomorphic so the editor's "Speech" tab and the
server route share one algorithm). Snippets gained a nullable `speech_text`
column = optional spoken-text override (NULL ⇒ derive from markdown at play
time). Relates to [[project-snippets]], [[vercel-commit-author-email]].


**UPDATE:** output is no longer MP3/lamejs — it's **AAC-LC in fragmented MP4** (so it streams on iOS ManagedMediaSource). PCM→AAC via a vendored `vo-aacenc` WASM encoder (Apache-2.0) + `mp4-muxer`; see [[audio-player]] for the engine/build details. `streamSpeechMp3`→`streamSpeechFmp4`; cache stores `.m4a`.
