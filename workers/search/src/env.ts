/** Bindings for the search Worker (`search` / `search-preview`). See wrangler.search.jsonc. */
export type SearchEnv = {
	/** Dedicated search D1 database (SP-1.1): `cultpodcasts-search`, or `cultpodcasts-search-preview` on search-preview. Never apiDB. */
	SEARCH_DB: D1Database;
	/** The shared limit on long searches (Api #525, long-search-gate.ts). Unbound means no limit. */
	LONG_SEARCH_GATE?: DurableObjectNamespace;
	/** Non-secret: production | preview | local. */
	searchEnvironment?: string;
};
