-- ============================================================
-- Snippets: optional hand-tuned spoken-text override for TTS.
-- ============================================================
-- body_markdown stays the canonical content. speech_text is an
-- OPTIONAL plain-text override of what the text-to-speech engine
-- reads aloud, edited on the snippet's Edit screen.
--
--   NULL            -> derive the spoken text from body_markdown at
--                      play time (so future markdown edits are picked
--                      up automatically).
--   non-NULL string -> speak this verbatim instead.
--
-- The editor can "Regenerate from Markdown" to refill it from the
-- current body at any time.
alter table snippets
  add column if not exists speech_text text;

comment on column snippets.speech_text is
  'Optional plain-text override for TTS. NULL = derive from body_markdown at play time.';
