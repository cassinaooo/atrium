-- ============================================================
-- Snippets: LLM-refined markdown for TTS reading ("Refine with LLM").
-- ============================================================
-- body_markdown stays the CANONICAL, user-authored content and is never
-- touched by refinement. refined_markdown is an optional, LLM-produced
-- TTS-friendly version of the SAME content (headers prefixed "Title:",
-- code blocks summarized, UUIDs bracketed, TOCs collapsed, formatting
-- artifacts repaired — prose verbatim by hard constraint).
--
--   NULL            -> nothing refined; display + TTS derive from
--                      body_markdown as before.
--   non-NULL string -> the view page renders it and TTS reads it.
--                      Reverting = setting it back to NULL (the original
--                      is always intact in body_markdown).
--
-- Cache/replay: the TTS audio cache is content-addressed on the spoken
-- text, which now derives from refined_markdown when present. Setting a
-- refinement therefore changes the hash -> cache miss -> fresh audio;
-- reverting restores the original hash -> the original audio is still a
-- cache hit. No invalidation bookkeeping needed.
--
-- Editing body_markdown CLEARS the refinement (it described the old
-- body) — enforced by the PATCH route, not a trigger, so the API layer
-- stays the single writer.
alter table snippets
  add column if not exists refined_markdown text,
  add column if not exists refined_at timestamptz,
  add column if not exists refine_prompt_version text;

comment on column snippets.refined_markdown is
  'Optional LLM-refined TTS-friendly markdown. NULL = unrefined. body_markdown stays canonical; revert = NULL.';
comment on column snippets.refined_at is
  'When refined_markdown was accepted.';
comment on column snippets.refine_prompt_version is
  'Version tag of the refinement prompt that produced refined_markdown (for A/B + debugging).';
