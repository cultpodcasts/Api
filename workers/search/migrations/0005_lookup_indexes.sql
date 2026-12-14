-- cultpodcasts/Api#359 (read-only MCP tools): indexes for lookup by service id.
--
-- `GET /lookup/episode/{spotify|apple|youtube}/{id}` on the search Worker reads search_docs by
-- spotify_id, apple_id or youtube_id. Without these it scans the whole table. Plain b-tree indexes:
-- no FTS change (search_fts and its column order are unchanged, see 0001), no new columns.
-- Numbered 0005 because 0002 (title_norm) and 0003/0004 are already applied.
-- Apply path (cultpodcasts/Api#360, option B): the search-stack preview job applies migrations on
-- same-repo PRs, so this lands on the preview D1 with PR #360. Production applies only after merge.
-- Rollback: DROP INDEX idx_search_docs_spotify_id, idx_search_docs_apple_id and idx_search_docs_youtube_id
-- (one statement each), reset search_meta schema_version to 4, and roll the Worker back WITH it: an older
-- build left on schema_version 5 answers /health 503 (same pattern as 0003 and 0004). CREATE INDEX IF NOT
-- EXISTS keeps a partly applied file re-runnable.

CREATE INDEX IF NOT EXISTS idx_search_docs_spotify_id ON search_docs (spotify_id);
CREATE INDEX IF NOT EXISTS idx_search_docs_apple_id ON search_docs (apple_id);
CREATE INDEX IF NOT EXISTS idx_search_docs_youtube_id ON search_docs (youtube_id);

UPDATE search_meta SET value = '5' WHERE key = 'schema_version';
