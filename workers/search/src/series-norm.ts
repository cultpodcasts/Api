/**
 * The comparison form of a series (podcast) name, stored in `search_docs.series_name_norm`
 * (migration 0006, cultpodcasts/Api#365) and computed again for the `series` query of
 * `GET /docs/{id}`. The write path and the read path both call this one function, so they cannot drift.
 *
 * Lowercase, then Unicode NFKD, then every combining mark removed, then lowercase again (NFKD
 * can expand a compatibility character to capitals), then trimmed. Consequences:
 * - "Café" and "cafe" match; "Ünal" and "unal" match.
 * - Turkish "İstanbul" (dotted capital I) matches "istanbul" and "Istanbul": its lowercase is "i" plus a
 *   combining dot, and the dot is removed. Dotless "ı" is a distinct letter with no decomposition, so
 *   "ISTANBUL" does not match "ıstanbul".
 * - "ß" is kept as is (no ss expansion): "Straße" does not match "Strasse".
 * - Letters that are not a base letter plus a mark (ø, ł, đ) are kept as is.
 * Change it only together with a migration that backfills the column (a stored value written by an
 * older function would stop matching).
 */
export function normalizeSeriesName(name: string): string {
	return name
		.toLowerCase()
		.normalize("NFKD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase()
		.trim();
}
