-- Per-user TTS voice preference (Settings → "Text to speech").
-- Unlike the client-only display/speed prefs, this one is server-authoritative
-- so it syncs across a user's devices/sessions. The value is a Vertex prebuilt
-- voiceName ('Orion' male / 'Flare' female — see src/lib/tts-config.ts) and feeds
-- the TTS routes' synthesis + content-addressed cache key.
--
-- Backward-compatible (expand): NOT NULL with a default, so every existing row
-- backfills to the historical default 'Orion' and old code that ignores the
-- column keeps working.
alter table users
  add column if not exists tts_voice text not null default 'Orion';
