-- Migration number: 0004 	 2026-12-02
-- RPP #1647 slice 4 (epic #1616, NewsShow under NewsOrganisation): the search document gains
-- `newsShowId` / `newsShowName`, the show-hub filter fields. `seriesName` stays the organisation,
-- so the organisation hub (`seriesName eq '<org>'`) keeps returning every brand.
--
-- Rows: a report under a show carries the show's Cosmos id and (denormalised) name; desk reports
-- and every non-news kind carry NULL. Desk `/news/{org-slug}/{id}` and the org hub are unchanged.
--
-- Not in FTS: `news_show_name` is stored but deliberately out of `search_fts`. The FTS column
-- list is a ranking contract (migration 0001); widening it needs a shadow rebuild (SP-2.3), and
-- the show hub filters on `news_show_id`, not on text. The same is true of `youtube_alternates`
-- (migration 0003, "not in FTS" above). The ALTER only touches the live generation, as 0003
-- does, so a mid-flight rebuild keeps its own columns.
--
-- `news_show_id` gets the browse-path index the other hub filters have (release-ordered, id
-- tie-break); the filter columns already read this way via `idx_search_docs_series_release`.

ALTER TABLE search_docs ADD COLUMN news_show_id TEXT;
ALTER TABLE search_docs ADD COLUMN news_show_name TEXT;

CREATE INDEX idx_search_docs_news_show_release ON search_docs (news_show_id, release DESC, id);

UPDATE search_meta SET value = '4' WHERE key = 'schema_version';
