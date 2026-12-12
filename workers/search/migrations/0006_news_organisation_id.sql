-- Migration number: 0006 	 2026-12-12
-- RPP #1414 (TV shows optionally owned by a news organisation): the search document gains
-- `newsOrganisationId`, the owning organisation of the TV show a TvShowEpisode belongs to.
-- Filter only: it is not returned, not in the Azure retrievable shape and not in FTS (the FTS
-- column list is a ranking contract, migration 0001). Documents without an owner, and every
-- other kind, carry NULL; an upsert that omits the field writes NULL on conflict, which is how
-- clearing the facet reaches D1.
--
-- Additive: a nullable column and a browse-path index (release-ordered, id tie-break, like
-- `idx_search_docs_news_show_release` in 0004). The ALTER only touches the live generation, as
-- 0003 and 0004 do, so a mid-flight rebuild keeps its own columns.

ALTER TABLE search_docs ADD COLUMN news_organisation_id TEXT;

CREATE INDEX idx_search_docs_news_org_release ON search_docs (news_organisation_id, release DESC, id);

UPDATE search_meta SET value = '6' WHERE key = 'schema_version';
