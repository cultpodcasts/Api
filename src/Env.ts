import type { BrowserWorker } from "@cloudflare/puppeteer";

export type Env = {
	shortner: KVNamespace;
	/** The website Worker's `redirects` namespace (privateRedirects.ts). Production `api` only. */
	redirects?: KVNamespace;
	Curated: KVNamespace;
	/** Streaming prepare meta cache (`stream-meta:v2:<url>`). */
	StreamMeta: KVNamespace;
	/** Cloudflare Browser Rendering binding for prepare HTML fetch. */
	BROWSER?: BrowserWorker;
	/**
	 * US-placed scrape Worker (service binding). Used when scrapeProfiles.region === "us".
	 */
	SCRAPE_US?: Fetcher;
	/**
	 * Production D1 search Worker (service binding, SP-1.3): Worker `search`
	 * (`cultpodcasts-search`). Locally this is `search-local`. Serves
	 * `POST /indexes/{index}/docs/search` over D1. The served `/search` engine is
	 * `searchPrimaryEngine` (Azure by default). When primary is Azure and
	 * `searchShadowEnabled` is on, a sampled fraction also query this binding (or
	 * `SEARCH_PREVIEW` if `searchD1Index` is preview) on `waitUntil` (SP-3.1).
	 * Required: every wrangler env that runs `POST /search` binds `SEARCH`.
	 */
	SEARCH: Fetcher;
	/**
	 * Preview D1 search Worker (`search-preview` / `cultpodcasts-search-preview`).
	 * Required on api-preview (the only env that binds it). Used when `searchD1Index` is `preview`,
	 * and always by the `/search/admin/*` routes there (searchAdminDocs.ts).
	 */
	SEARCH_PREVIEW?: Fetcher;
	/** Rate limiting binding for `/mcp` and the `read:mcp` search routes (cultpodcasts/Api#364, mcpRateLimit.ts). */
	MCP_RATE_LIMITER?: RateLimit;
	auth0Issuer: string;
	auth0Audience: string;
	/** Optional audience of a person's MCP token (Api#416); default `<auth0Audience>/mcp` (mcpAudience in mcpReadAccess.ts). */
	auth0McpAudience?: string;
	auth0ClientId: string;
	/** Worker secret: comma-separated network numbers served the MCP route alone (restrictedNetworks.ts). */
	RESTRICTED_NETWORK_ASNS?: string;
	/**
	 * Worker secrets for Microsoft Entra app tokens on the machine writer routes
	 * (cultpodcasts/RedditPodcastPoster#1918, docs/entra-machine-writers.md). Entra acceptance is off
	 * unless all three are set (a Worker without them deploys and behaves as before): tenant id, app registration client id (`aud`), and the Functions'
	 * managed identity client id (`azp`).
	 */
	entraTenantId?: string;
	entraAudience?: string;
	entraWriterClientId?: string;
	/**
	 * Optional: the client a developer signs in with (the Azure CLI) to append hero episodes from a console
	 * (cultpodcasts/RedditPodcastPoster#2023). Unset means no person's Entra token is accepted.
	 */
	entraConsoleClientId?: string;
	apihost: string;
	apikey: string;
	/** Azure Functions origin only (`https://api-infra.azurewebsites.net`). Paths live in `AzureResourcePaths`. */
	azureApiOrigin: string;
	stagingHostSuffix: string;
	/**
	 * CSV of streaming ServiceKeys that use CF Browser Rendering on prepare (e.g. `itvx`).
	 * Legacy overlay on contract scrapeProfiles; empty = contract defaults / profiles only.
	 * Secret (not wrangler vars).
	 */
	browserRenderingServices?: string;
	/** Non-secret: production | preview | local — drives OpenAPI docs title. */
	apiEnvironment?: string;
	/**
	 * SP-4.1 served-engine switch (`azure` / `d1`, enum SearchEngine). Default azure.
	 * `POST /search` and the page-details lookups (pageSearch.ts, Api#595) both follow it.
	 * The value per env is in wrangler.jsonc: production is `d1` since SP-4.2.
	 */
	searchPrimaryEngine?: string;
	/**
	 * Which D1 Worker to use when D1 is the primary engine or the shadow target
	 * (`production` / `preview`, enum SearchD1Index). Default production.
	 */
	searchD1Index?: string;
	/**
	 * SP-3.1 shadow-query kill switch (`"true"` / `"false"`). Default off (safe) until
	 * explicitly enabled. Sample rate and top-N stay in the other `searchShadow*` vars.
	 * Shadow is skipped when `searchPrimaryEngine` is d1 (do not shadow D1 against itself).
	 */
	searchShadowEnabled?: string;
	/** Fraction of `/search` requests to also send to the D1 search Worker (0–1). Default `0.01`. */
	searchShadowSampleRate?: string;
	/** Leading hit ids compared between Azure and D1. Default `10`. */
	searchShadowTopN?: string;
	/** Abort the first shadow D1 attempt after this many ms (100–30000). Default `1500` (Api #346). */
	searchShadowTimeoutMs?: string;
	/**
	 * Abort the one shadow D1 retry after this many ms (100–30000, never below `searchShadowTimeoutMs`);
	 * a retry that still times out logs as `d1Unavailable`. Default `5000` (Api #346).
	 */
	searchShadowRetryTimeoutMs?: string;
	PROFILE_DURABLE_OBJECT: DurableObjectNamespace<import("./ProfileDurableObject").ProfileDurableObject>;
	HERO_CURATION_DURABLE_OBJECT: DurableObjectNamespace<import("./HeroCurationDurableObject").HeroCurationDurableObject>;
	DISCOVERY_CURATION_DURABLE_OBJECT: DurableObjectNamespace<
		import("./DiscoveryCurationDurableObject").DiscoveryCurationDurableObject
	>;
	Content: R2Bucket;
	Data: R2Bucket;
	apiDB: D1Database;
	/** MCP audit log, `cultpodcasts-mcp-audit` (cultpodcasts/Api#412). Bound on production `api` only. */
	mcpAuditDB?: D1Database;
	/**
	 * Secret proving to Azure that a `write:mcp` change came through this Worker (cultpodcasts/Api#412 D1). Only Jon
	 * creates and sets it; while it is unset no write tool applies anything.
	 */
	mcpWriteProof?: string;
	/** One data point per `/search` request, read by the D1 outage monitor (Api #503). */
	Analytics: AnalyticsEngineDataset;
	/**
	 * Search shadow soak samples (cultpodcasts/Api#304): one data point per `search shadow` sample,
	 * read back by `/docs/search-shadow-soak`. Dataset per environment (`searchShadowAnalyticsDataset`).
	 */
	SearchShadowAnalytics?: AnalyticsEngineDataset;
	/** Non-secret: the Analytics Engine dataset name behind `SearchShadowAnalytics` (for the SQL API). */
	searchShadowAnalyticsDataset?: string;
	/** Non-secret: Cloudflare account id for the Analytics Engine SQL API. */
	cloudflareAccountId?: string;
	/** Secret: Cloudflare account API token with only `Account Analytics: Read` (soak page). */
	cfAnalyticsReadToken?: string;
	overrideHost: string | undefined | null;
};
