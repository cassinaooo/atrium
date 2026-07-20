-- Per-user TTS MODEL (server-authoritative; NOT customer-exposed via API/UI).
-- General users run the GA `gemini-2.5-pro-tts`; a couple of internal accounts are
-- pinned to the higher-quality preview `gemini-3.1-flash-tts-preview` (set MANUALLY
-- after this migration lands). The model is part of the content-addressed audio +
-- alignment cache key (sha256 of model+voice+spoken-text) — see src/lib/tts-config.ts.
--
-- FULLY EXPAND-COMPATIBLE — safe to merge to prod BEFORE the slot-aware app code:
--   * The new column has a default, and old code simply ignores it.
--   * `tts_voice` now stores a model-independent SLOT ('male'/'female') going forward
--     (default flips to 'male'), but we do NOT rewrite existing rows. Old code keeps
--     reading the legacy voiceNames ('Orion'/'Flare') fine, and the new code's
--     resolveSlot() maps a legacy value on read ('Flare'→female, else→male). So a
--     female user's stored 'Flare' resolves correctly under BOTH old and new code —
--     no gap regression, no data migration. Stored values self-heal to a slot on the
--     user's next Settings save.
alter table users
  add column if not exists tts_model text not null default 'gemini-2.5-pro-tts';

alter table users alter column tts_voice set default 'male';
