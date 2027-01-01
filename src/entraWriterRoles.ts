/** Entra app roles the Functions' managed identity is assigned (docs/entra-machine-writers.md). */
export const ENTRA_SEARCH_INDEX_WRITE_ROLE = "SearchIndex.Write";
export const ENTRA_HERO_CURATION_WRITE_ROLE = "HeroCuration.Write";
/** Read and write the website's redirects (RPP #2193, privateRedirects.ts). Accepted from no other credential. */
export const ENTRA_REDIRECTS_ROLE = "Redirects.ReadWrite";
/** Read a claimed proposal back to apply it (Api#603, privateProposals.ts). Accepted from no other credential. */
export const ENTRA_PROPOSALS_ROLE = "Proposals.Read";
export type EntraWriterRole =
	| typeof ENTRA_SEARCH_INDEX_WRITE_ROLE
	| typeof ENTRA_HERO_CURATION_WRITE_ROLE
	| typeof ENTRA_REDIRECTS_ROLE
	| typeof ENTRA_PROPOSALS_ROLE;
