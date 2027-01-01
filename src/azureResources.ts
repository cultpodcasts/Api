import { Endpoint } from "./Endpoint";

/**
 * Azure Functions HTTP routes from RPP `Cloud/Api` (`Route = ...`).
 * Host/origin is secret (`azureApiOrigin`); paths are not.
 */
export const AzureResourcePaths = {
	[Endpoint.submit]: "/api/SubmitUrl",
	[Endpoint.podcastIndex]: "/api/podcast/index",
	[Endpoint.episodePublish]: "/api/episode/publish",
	[Endpoint.discoveryCuration]: "/api/DiscoveryCuration",
	[Endpoint.episode]: "/api/episode",
	[Endpoint.publicEpisode]: "/api/public/episode",
	[Endpoint.outgoingEpisodes]: "/api/episodes/outgoing",
	[Endpoint.awaitingApprovalEpisodes]: "/api/episodes/awaiting-approval",
	[Endpoint.podcast]: "/api/podcast",
	[Endpoint.subject]: "/api/subject",
	[Endpoint.people]: "/api/people",
	[Endpoint.person]: "/api/person",
	[Endpoint.publishHomepage]: "/api/publish/homepage",
	[Endpoint.pushSubscriptions]: "/api/pushsubscription",
	[Endpoint.searchIndexer]: "/api/searchindex/run",
	[Endpoint.discoverySchedule]: "/api/discovery-schedule",
	[Endpoint.eliminationTerms]: "/api/elimination-terms",
	[Endpoint.xPostOrder]: "/api/x-post-order",
	[Endpoint.xPostQueue]: "/api/x-post-queue",
	[Endpoint.supportedLanguages]: "/api/supported-languages",
	[Endpoint.titleCasingRules]: "/api/title-casing-rules",
	[Endpoint.tvShow]: "/api/tvshow",
	[Endpoint.tvShowEpisode]: "/api/tvshowepisode",
	[Endpoint.film]: "/api/film",
	[Endpoint.discoverySubmissions]: "/api/DiscoverySubmissions",
	[Endpoint.discoveryReports]: "/api/DiscoveryReports",
	[Endpoint.newsOrganisation]: "/api/newsorganisation",
	[Endpoint.newsShow]: "/api/newsshow",
	[Endpoint.newsReport]: "/api/newsreport",
	[Endpoint.catalogueIdentityLookup]: "/api/catalogue/identity/lookup",
	[Endpoint.stagedSubmissions]: "/api/StagedSubmissions",
	[Endpoint.proposal]: "/api/proposal"
} as const satisfies Record<Endpoint, string>;
