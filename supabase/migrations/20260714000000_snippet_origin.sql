-- Where a snippet came from: 'user' (authored/pasted/share-accepted) or
-- 'sample' (the onboarding passage seeded by provisionUser on first sign-in).
-- Drives the sample-listening conversion funnel (sample.listened) and the
-- per-passage engagement events — analytics only, no behavior change.
--
-- Backward-compatible (expand-only): additive column with a default, so code
-- deployed before this migration keeps inserting/selecting unaffected.
alter table snippets
  add column if not exists origin text not null default 'user';

-- Backfill rows seeded before the column existed. The seed always uses the
-- DEFAULT_PASSAGE title verbatim (src/lib/default-passage.ts), so a title match
-- is the best available signal for historical rows; a user-authored passage
-- coincidentally titled this is noise-level for the funnel.
update snippets set origin = 'sample' where title = 'How to use the app';
