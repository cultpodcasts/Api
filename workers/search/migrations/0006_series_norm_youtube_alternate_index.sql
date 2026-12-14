-- Migration number: 0006
-- cultpodcasts/Api#365 (follow-up to #359 / PR #360): MCP lookup matches YouTube alternates and
-- series names that are not ASCII.
--
-- 1. `series_name_norm`: the series name case-folded and with diacritics stripped, so
--    `GET /docs/{id}?series=` (get_podcast_episode) finds "Café Crime" from "cafe crime". The value is
--    `normalizeSeriesName` in workers/search/src/series-norm.ts (lowercase, NFKD, combining marks
--    removed, trimmed). SQLite cannot do Unicode normalisation, so unlike title_norm (0002) no trigger
--    can compute it: the write path (`toDocRow` in admin-docs.ts, which the SP-1.4 upsert and the SP-2.3
--    rebuild both use) sets it on every upsert, so new rows and updates stay in step.
--    Backfill: rows whose series_name is printable ASCII get lower(trim(series_name)), which is exactly
--    what normalizeSeriesName returns for ASCII. Rows with any other character stay NULL here (SQL
--    cannot fold them); the read path falls back to the previous ASCII-only comparison for a NULL
--    value, and the next push of the document (or a rebuild) fills it. search_docs_au does not fire
--    (series_name_norm is not an FTS column), so the backfill does not touch search_fts.
-- 2. `idx_search_docs_youtube_alternates`: a partial index over the documents that have
--    youtube_alternates (migration 0003), so the alternate-id lookup reads only those rows instead of
--    scanning search_docs. No FTS change.
-- Apply path: the search-stack workflow applies it (preview on same-repo PRs, production after merge).
-- Rollback: DROP INDEX idx_search_docs_youtube_alternates; ALTER TABLE search_docs DROP COLUMN
-- series_name_norm; reset search_meta schema_version to 5, and roll the Worker back WITH it (an older
-- build left on schema_version 6 answers /health 503, same as 0003 to 0005). The ALTER ADD COLUMN has no
-- IF NOT EXISTS in SQLite (as in 0003 and 0004); the index and the backfill are re-runnable.

ALTER TABLE search_docs ADD COLUMN series_name_norm TEXT;

UPDATE search_docs
SET series_name_norm = lower(trim(series_name))
WHERE series_name IS NOT NULL AND series_name NOT GLOB '*[^ -~]*';

CREATE INDEX IF NOT EXISTS idx_search_docs_youtube_alternates ON search_docs (id) WHERE youtube_alternates IS NOT NULL;

UPDATE search_meta SET value = '6' WHERE key = 'schema_version';
