---
name: tts-voice-selection
description: "User-selectable TTS voice (Settings → Text to speech): server-synced users.tts_voice column + how voice threads into synthesis, the content-addressed cache key, and browser cache via ?voice."
metadata: 
  node_type: memory
  type: project
  originSessionId: f096a40d-427a-4ccc-836b-0f0ded644eb8
---

PR #214 (branch `feature/tts-voice-selection`): Settings gained a **"Text to
speech"** section — pick the reading voice **Male = Orion** (default) or
**Female = Flare**. Both are real Vertex `prebuiltVoiceConfig.voiceName` values
(passed straight through `src/lib/tts.ts`); smoke-tested HTTP 200 + distinct
audio on `gemini-3.1-flash-tts-preview` us-central1 (unlike "Glow" which 500s —
see [[vertex-tts]]).

**Persistence = SERVER-side (syncs across devices)**, unlike the on-device
display/speed prefs. New `users.tts_voice text not null default 'Orion'` column
(expand-only migration; existing rows backfill to the default → all cached Orion
clips stay valid). `getUserProfile` selects it (+ `UserProfile.tts_voice`),
`updateUserVoice` writes it, `PATCH /api/profile` accepts a `voice` validated
against the `{Orion,Flare}` allowlist (`isTtsVoice`/`resolveVoice` in
`tts-config.ts`, alongside `VOICE_OPTIONS` + `DEFAULT_VOICE`). The profile PATCH
is now partial (name and/or voice).

**Threading (the non-obvious part).** Voice must reach BOTH the server (synth +
cache key) and the client (browser cache bust). Chosen design (owner-confirmed):
*client passes a validated `?voice`*, no per-request DB read.
- Client source of truth: a root-layout **`VoiceProvider`** (`src/context/`) that
  hydrates the voice via a **one-time client `GET /api/profile` on mount** (NOT a
  server-seeded layout DB read — see the SSR gotcha below); `useVoice()` →
  `{voice,setVoice}`. `TextToSpeechSettings` persists-on-select and calls `setVoice`
  for immediate effect on this device. Settings still server-renders the selected
  voice from `getUserProfile` (its own read).
- URL builders (`snippet-audio.ts` `voiceParam`/`snippetAudioUrl`/`segmentTracks`
  /`sharedSnippetAudioUrl`/`previewSegmentTrack`, `useAlignment`,
  `offline-download`) append **`&voice=` ONLY when non-default** → default-voice
  URLs are byte-identical to before (no cache churn), and the differing query
  makes the browser cache each voice separately.
- Routes `/tts`, `/shares/tts`, `/tts/preview`, `/align`, `/clip/markers` read
  `resolveVoice(?voice)` and fold it into `renderClip(snippet,seg,voice)` /
  `audioCacheKey(text,voice,model)` + the synth call + aligner `meta.voice`.
  `render-clip.ts` (`toClip`/`renderClip`/`renderClips`) took a `voice` param
  (default `DEFAULT_VOICE`).

**KEY INSIGHT — alignment stays correct for a non-default voice with NO Python
aligner change:** the aligner **decodes the cached `.m4a` by audio_key** (does
NOT re-synthesize — see [[forced-alignment-streaming]]). So keying the /align +
/clip/markers routes by the same voice-aware clipKey is sufficient; they fetch
the exact Flare clip /tts cached. `requestAlign` didn't need a `voice` field.

Cache key is `sha256(model + voice + format + text)` (already voice-aware, just
hardcoded to `DEFAULT_VOICE` before). Relates to [[vertex-tts]], [[audio-player]],
[[project-instant-passage-overlay]], [[project-snippets]].

**SSR GOTCHA (cost 2 CI round-trips) — the root layout must NOT do a DB read.**
First attempt seeded the voice via `getUserVoice(session.user.id)` in the root
layout. TWO problems: (1) `next build` statically prerenders `/_not-found` THROUGH
the root layout, and CI builds with `DISABLE_AUTH=true` → `auth()` returns a stub
session → the query ran `pg` with **no `DATABASE_URL` at build** → threw "Missing
required environment variable: DATABASE_URL" → build failed (tsc + dev are fine;
ONLY `next build` catches it — reproduce: `DATABASE_URL="" DISABLE_AUTH=true npm
run build`). (2) Even guarded, it added a Postgres query to EVERY page render
(`auth()` is JWT-only so it can't be piggybacked), which under CI's contended
4-worker Supabase added latency/DB-pressure that correlated with a flaky
audio-timing spec (`continue-playback:260`) failing. **Final fix: don't read the
DB in the layout at all — hydrate client-side (`VoiceProvider` → `GET
/api/profile` on mount).** Lesson: seed per-user client state via a client fetch,
not a blocking root-layout DB read.

**CI red herring (resolved):** the PR's only CI failure was `continue-playback:260`
— a PRE-EXISTING flake from a SIBLING feature (`display-font-size`, #212, which
changed the default reading size to Medium/16px and broke that spec's calibrated
120px follow-scroll delta). NOT caused by this PR. Fixed on main by #217 (pin the
spec to Large/18px); resolved here by `git merge origin/main`. Lesson: when your PR
is red on a spec you didn't touch, check for a sibling `fix/*` branch and the
merge-base — another in-flight feature may have broken shared ground.

**Debugging note:** the CI Playwright trace artifact (`gh run download <id> --name
playwright-traces`; unzip trace.zip with python `zipfile`) shows the actual
request URLs — that's how I proved the failing spec fetched
`/tts?v=…&seg=3` with NO `&voice=` (default voice → identical to main → my logic
uninvolved). `error-context.md` in the artifact has the ARIA page snapshot at
failure.
