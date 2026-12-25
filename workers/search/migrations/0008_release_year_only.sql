-- Migration number: 0008
-- cultpodcasts/RedditPodcastPoster#2024 (RPP PR #2103): a news report's release may be only a year. It is
-- still stored in `release` as 1 January of that year (so it sorts there); this column tells a reader to
-- show the year alone.
--
-- WRITTEN, NOT APPLIED here. It must never be applied to production by hand or without Jon's approval:
-- production applies it in the approval-gated search-stack apply job, before the Worker deploy. This schema
-- and the Api search Worker must be live before RPP sends `releaseYearOnly` (an older Worker answers 400).
--
-- Nullable with no default: 1 means year only, NULL means a full date (RPP omits the field unless true, and
-- an upsert without it writes NULL, so a later full date clears the mark).
--
-- Not in FTS and not indexed: nothing filters, facets or sorts on it, and the FTS column list is a ranking
-- contract (migration 0001), so this is an ALTER only. No shadow rebuild. The rebuild copies the live
-- schema, so a rebuild started after this migration carries the column; one started before it is refused
-- as stale (409), as for 0003 to 0007.
-- Rollback: ALTER TABLE search_docs DROP COLUMN release_year_only; reset search_meta schema_version to 7,
-- and roll the Worker back WITH it (an older build left on schema_version 8 answers /health 503). The
-- ALTER ADD COLUMN has no IF NOT EXISTS in SQLite (as in 0003, 0004, 0006 and 0007).

ALTER TABLE search_docs ADD COLUMN release_year_only INTEGER;

UPDATE search_meta SET value = '8' WHERE key = 'schema_version';
