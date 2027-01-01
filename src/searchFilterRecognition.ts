/**
 * Whether a `POST /search` filter is one the website or the Worker is expected to send, for the
 * search log only: the filter is forwarded unchanged whatever this says.
 *
 * Covers the same OData subset as `parseODataFilter` in workers/search/src/odata.ts (not imported:
 * the api bundle must not pull in the search Worker). tests/search-log-level.business-rules.spec.ts
 * runs a hand-written list of filters and fields through both, so a field added to the parser must
 * be added here and to that list.
 */

/** Longest filter shape (quoted values removed) worth matching; the website's are far shorter. */
const MAX_SHAPE_LENGTH = 500;

const LITERAL = "\u0001";
const CLAUSE = "\u0002";

const FIELD = "(?:seriesName|podcastName|newsShowId|newsShowName|newsOrganisationId|newsOrganisationName|contentKind|lang|id|title)";
const LIST = `${LITERAL}(?:\\s*,\\s*${LITERAL})?`;

const CLAUSES = [
	new RegExp(`subjects/any\\(\\s*s\\s*:\\s*(?:s\\s+eq\\s+${LITERAL}|search\\.in\\(\\s*s\\s*,\\s*${LIST}\\s*\\))\\s*\\)`, "g"),
	new RegExp(`search\\.in\\(\\s*${FIELD}\\s*,\\s*${LIST}\\s*\\)`, "g"),
	new RegExp(`\\b${FIELD}\\s+(?:eq|ne)\\s+(?:${LITERAL}|null\\b)`, "g")
];

const GROUP = new RegExp(`\\(\\s*${CLAUSE}\\s*\\)`, "g");
const JOINED = new RegExp(`${CLAUSE}\\s+(?:and|or)\\s+${CLAUSE}`, "g");

export function isRecognisedSearchFilter(filter: string): boolean {
	if (filter.includes(LITERAL) || filter.includes(CLAUSE)) return false;
	// Values are what visitors and titles contain, so only the shape around them is matched.
	let shape = filter.replace(/'(?:[^']|'')*'/g, LITERAL);
	if (shape.length > MAX_SHAPE_LENGTH) return false;
	for (const clause of CLAUSES) {
		shape = shape.replace(clause, CLAUSE);
	}
	let previous: string;
	do {
		previous = shape;
		shape = shape.replace(GROUP, CLAUSE).replace(JOINED, CLAUSE);
	} while (shape !== previous);
	return shape.trim() === CLAUSE;
}
