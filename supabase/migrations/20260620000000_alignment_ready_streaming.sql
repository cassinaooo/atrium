-- ============================================================
-- alignment_ready: per-sentence STREAMING timing (Phase 2).
-- ============================================================
-- Phase 1 used this table purely as a nudge: a row meant "alignment for this
-- paragraph landed — refetch the canonical /align object". Phase 2's streaming
-- aligner finalizes sentences ONE AT A TIME while the audio is still synthesizing,
-- and pushes each finalized sentence's real timestamp here so the reading view can
-- upgrade that sentence DURING the first play — no whole-object refetch per sentence.
--
-- Additive + backward-compatible (expand/contract): all new columns are nullable
-- or defaulted, so the existing Phase-1 insert path (snippet_id, seg, audio_key,
-- aligner_version) keeps working unchanged and still reads as a `done=true` refetch
-- nudge. A streaming run inserts incremental `done=false` rows carrying the batch of
-- sentences finalized so far, then a final `done=true` row once the canonical object
-- is written (which the client refetches, exactly as in Phase 1).

alter table alignment_ready
  -- The sentences finalized in THIS push: [{ "i": int, "start": num|null, "end": num|null }].
  -- NULL on a plain Phase-1/refetch nudge. Timestamps only — NO transcript text, so the
  -- table stays low-sensitivity (the spoken text still comes only through the
  -- authenticated align route).
  add column if not exists sentences jsonb,

  -- false = an incremental streaming row (apply the `sentences` delta, more coming).
  -- true  = the canonical object is written; refetch /align?seg=N (Phase-1 behaviour).
  add column if not exists done boolean not null default true,

  -- Clip duration once known (the final row), so the client can map sentence start
  -- fractions without waiting for the refetch. NULL on incremental rows.
  add column if not exists audio_sec real;

-- No new index/RLS needed: reads are still by snippet_id (existing index +
-- owner-select policy), and the table is already in the supabase_realtime
-- publication, so the new columns ride the same Postgres-changes broadcast.
