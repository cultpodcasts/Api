-- Migration number: 0007
-- cultpodcasts/RedditPodcastPoster#1706 (RPP PR #1712): the parent podcast's Spotify show id and main
-- YouTube channel id on a search document, so a client can open the show on the service without a second
-- lookup. D1 only: there is no Azure AI Search change.
--
-- WRITTEN, NOT APPLIED here. Apply only when Jon approves (see the PR body for the order: this schema and
-- the Api search Worker must be live before RPP sends `podcastSpotifyId` / `podcastYouTubeId`).
--
-- Both columns are nullable plain text with no default: existing rows stay NULL until RPP re-sends them.
-- Names match RPP #1712 exactly: columns `podcast_spotify_id` / `podcast_youtube_id`, JSON keys
-- `podcastSpotifyId` / `podcastYouTubeId`.
--
-- Not in FTS and not indexed: nothing filters or looks up by these columns, and the FTS column list is a
-- ranking contract (migration 0001), so this is an ALTER only. No shadow rebuild. The rebuild copies the
-- live schema, so a rebuild started after this migration carries the columns; one started before it
-- is refused as stale (409), as for 0003 to 0006.
-- Rollback: ALTER TABLE search_docs DROP COLUMN podcast_youtube_id; ALTER TABLE search_docs DROP COLUMN
-- podcast_spotify_id; reset search_meta schema_version to 6, and roll the Worker back WITH it (an older
-- build left on schema_version 7 answers /health 503, same as 0003 to 0006). The ALTER ADD COLUMN has no
-- IF NOT EXISTS in SQLite (as in 0003, 0004 and 0006).

ALTER TABLE search_docs ADD COLUMN podcast_spotify_id TEXT;
ALTER TABLE search_docs ADD COLUMN podcast_youtube_id TEXT;

UPDATE search_meta SET value = '7' WHERE key = 'schema_version';
