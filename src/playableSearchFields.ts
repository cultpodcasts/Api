/** OData filters for one playable. Try seriesName first; podcastName is the live index. */
export function playableLookupFilters(name: string, id: string): readonly [string, string] {
	const escapedName = name.replaceAll("'", "''");
	const escapedId = id.replaceAll("'", "''");
	return [
		`(seriesName eq '${escapedName}') and (id eq '${escapedId}')`,
		`(podcastName eq '${escapedName}') and (id eq '${escapedId}')`
	];
}

/**
 * Keep the seriesName result on a hit or a 200 with no document.
 * Query podcastName only when the seriesName query failed (the field is missing on the live index).
 */
export function playableLookupPrefersSeries(series: { status: number; episode?: unknown }): boolean {
	return series.episode != null || series.status === 200;
}

export function playableCardTitle(episode: Record<string, unknown>): string {
	const title = episode["title"];
	if (typeof title === "string" && title.length > 0) {
		return title;
	}
	const legacy = episode["episodeTitle"];
	return typeof legacy === "string" ? legacy : "";
}
