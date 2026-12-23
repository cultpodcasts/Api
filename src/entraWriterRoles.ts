/** Entra app roles the Functions' managed identity is assigned (docs/entra-machine-writers.md). */
export const ENTRA_SEARCH_INDEX_WRITE_ROLE = "SearchIndex.Write";
export const ENTRA_HERO_CURATION_WRITE_ROLE = "HeroCuration.Write";
export type EntraWriterRole = typeof ENTRA_SEARCH_INDEX_WRITE_ROLE | typeof ENTRA_HERO_CURATION_WRITE_ROLE;
