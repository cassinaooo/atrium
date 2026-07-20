-- Per-user TTS MODEL (server-authoritative; NOT customer-exposed via API/UI).
-- General users run the GA `gemini-2.5-pro-tts`; a couple of internal accounts are
-- pinned to the higher-quality preview `gemini-3.1-flash-tts-preview` until its
-- quota is raised / it GAs (set MANUALLY after this migration lands). The model is
-- part of the content-addressed audio + alignment cache key (sha256 of
-- model+voice+spoken-text), so each model caches its own clips — see src/lib/tts-config.ts.
--
-- Backward-compatible (expand): NOT NULL with a default, so every existing row
-- backfills to 'gemini-2.5-pro-tts' and old code that ignores the column keeps working.
alter table users
  add column if not exists tts_model text not null default 'gemini-2.5-pro-tts';

-- Convert the existing `tts_voice` from a concrete Vertex voiceName to a
-- model-INDEPENDENT slot ('male' | 'female'). The actual voiceName is now derived
-- from (tts_model, slot) in src/lib/tts-config.ts — Orion/Flare on 3.1, Charon/Kore
-- on 2.5-pro — so a user's choice survives a model swap. Old values were 'Orion'
-- (male) / 'Flare' (female); anything unrecognized falls to 'male' (the historical
-- default). Idempotent: only rows not already a slot are converted.
update users
  set tts_voice = case when tts_voice = 'Flare' then 'female' else 'male' end
  where tts_voice not in ('male', 'female');

alter table users alter column tts_voice set default 'male';
