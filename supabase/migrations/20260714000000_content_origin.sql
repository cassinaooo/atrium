-- Where a piece of content came from — analytics only, no behavior change:
--   'user'   (default) authored / pasted / share-accepted
--   'sample' the onboarding passage seeded by provisionUser on first sign-in
--            (snippets only) — the sample-listening conversion funnel keys on it
--   'agent'  saved through the MCP connector (save_passage / save_link)
--
-- Backward-compatible (expand-only): additive columns with a default, so code
-- deployed before this migration keeps inserting/selecting unaffected. All
-- existing rows backfill to 'user' via the default; historical seeded sample
-- passages deliberately stay 'user' (the funnel is forward-looking).
alter table snippets
  add column if not exists origin text not null default 'user';

alter table items
  add column if not exists origin text not null default 'user';
