-- ============================================================
-- Snippet TTS audio cache (Supabase Storage).
-- ============================================================
-- Generated TTS audio (AAC in fragmented MP4) is cached so we don't re-call Gemini
-- we've already rendered. Content-addressed: the object path is a
-- hash of (model + voice + spoken text), so editing a snippet
-- changes the text -> new hash -> regenerates, with no stale audio
-- and no invalidation bookkeeping. Identical content across snippets
-- dedups for free.
--
-- Private bucket — the app reads/writes it with the service role key
-- (which bypasses RLS), same as the snippets table. Audio is served
-- to the browser through the /api/snippets/[id]/tts route, never via
-- a public Storage URL.
insert into storage.buckets (id, name, public)
values ('snippet-audio', 'snippet-audio', false)
on conflict (id) do nothing;
