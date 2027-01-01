-- Migration number: 0009
-- cultpodcasts/Api#596 (slice S4b of RPP #1672, ADR 0008 in RedditPodcastPoster): a news organisation
-- owns podcasts. An episode of such a podcast stays `kind` 'Episode' and carries its owner in
-- `news_organisation_id` / `news_organisation_name`, so the Podcast kind filter still matches it and the
-- News filter can add `newsOrganisationId ne null`. D1 only: there is no Azure AI Search change.
--
-- WRITTEN, NOT APPLIED here. It must never be applied to production by hand or without Jon's approval:
-- production applies it in the approval-gated search-stack apply job, before the Worker deploy. This
-- schema and the Api search Worker must be live before RPP sends `newsOrganisationId` (an older Worker
-- answers 400).
--
-- Both columns are nullable plain text with no default: every other row stays NULL.
-- Not in FTS: the FTS column list is a ranking contract (migration 0001), so this is an ALTER only, with
-- no shadow rebuild. The index holds only rows that have an organisation, with the release-ordered,
-- id tie-break shape of the other hub filters. A rebuild copies the live schema, so one started after
-- this migration carries the columns and index; one started before it is refused as stale (409).
-- Rollback: in this order. The #596 Worker selects both columns in every search, so dropping them while
-- it is live fails all searches.
--   1. Revert cultpodcasts/website#932 if it is live (it filters on newsOrganisationId).
--   2. Roll the Worker back. Searches work; /health answers 503 until schema_version is reset.
--   3. DROP INDEX idx_search_docs_news_organisation_release; ALTER TABLE search_docs DROP COLUMN
--      news_organisation_name; ALTER TABLE search_docs DROP COLUMN news_organisation_id; reset
--      search_meta schema_version to 8.
-- The ALTER ADD COLUMN has no IF NOT EXISTS in SQLite (as in 0003, 0004, 0006, 0007, 0008).

ALTER TABLE search_docs ADD COLUMN news_organisation_id TEXT;
ALTER TABLE search_docs ADD COLUMN news_organisation_name TEXT;

CREATE INDEX idx_search_docs_news_organisation_release ON search_docs (news_organisation_id, release DESC, id)
	WHERE news_organisation_id IS NOT NULL;

UPDATE search_meta SET value = '9' WHERE key = 'schema_version';
