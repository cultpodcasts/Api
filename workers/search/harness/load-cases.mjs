/**
 * SP-3.3 load-test query set (cultpodcasts/Api#229).
 *
 * Browse families mirror the website subject/podcast pages (empty `search` + OData filter +
 * facets). Free-text cases are a subset of the SP-1.8 ranking harness (`cases.ts`).
 *
 * Synanon is the subject that previously overloaded D1 under concurrent facet queries (Api#319).
 */

/** Subject browse pages that hit `subjects/any` + facets (≈94% of live traffic). */
export const browseSubjects = [
	"Synanon",
	"Scientology",
	"NXIVM",
	"Jonestown",
	"QAnon",
	"FLDS",
	"Heaven's Gate",
	"Twin Flames Universe"
];

/** Podcast / series browse (`seriesName eq`). */
export const browseSeries = ["Cults", "Mormon Stories", "Leaving Eden"];

/** Typed searches (subset of `harness/cases.ts` freeText). */
export const freeText = [
	"scientology",
	"nxivm keith raniere",
	"jonestown",
	"heaven's gate",
	"qanon",
	"l. ron hubbard",
	"twin flames universe",
	"synanon"
];

const subjectFilter = (subject) =>
	`subjects/any(s: s eq '${subject.replaceAll("'", "''")}')`;

const seriesFilter = (name) => `seriesName eq '${name.replaceAll("'", "''")}'`;

/**
 * Azure-shaped bodies the website posts to `POST /search`.
 * @returns {{ name: string, kind: "browse" | "text", body: Record<string, unknown> }[]}
 */
export function buildCases() {
	/** @type {{ name: string, kind: "browse" | "text", body: Record<string, unknown> }[]} */
	const cases = [];

	for (const subject of browseSubjects) {
		const filter = subjectFilter(subject);
		// Facet-only request (subject page chip load): historically the overload path.
		cases.push({
			name: `browse-subject-facets:${subject}`,
			kind: "browse",
			body: {
				search: "",
				filter,
				searchMode: "any",
				queryType: "simple",
				count: true,
				skip: 0,
				top: 0,
				facets: [
					"seriesName,count:1000,sort:count",
					"subjects,count:10,sort:count",
					"lang,count:20,sort:count",
					"contentKind,count:10,sort:count"
				],
				orderby: "release desc"
			}
		});
		// Results page under the subject.
		cases.push({
			name: `browse-subject-results:${subject}`,
			kind: "browse",
			body: {
				search: "",
				filter: `${filter} and (lang eq 'en' or lang eq null)`,
				searchMode: "any",
				queryType: "simple",
				count: true,
				skip: 0,
				top: 20,
				facets: [],
				orderby: "release desc"
			}
		});
	}

	for (const series of browseSeries) {
		cases.push({
			name: `browse-series:${series}`,
			kind: "browse",
			body: {
				search: "",
				filter: seriesFilter(series),
				searchMode: "any",
				queryType: "simple",
				count: true,
				skip: 0,
				top: 20,
				facets: ["subjects,count:1000,sort:count"],
				orderby: "release desc"
			}
		});
	}

	for (const q of freeText) {
		cases.push({
			name: `text:${q}`,
			kind: "text",
			body: {
				search: q,
				filter: "",
				searchMode: "any",
				queryType: "simple",
				count: true,
				skip: 0,
				top: 20,
				facets: ["subjects,count:10,sort:count"],
				orderby: ""
			}
		});
	}

	return cases;
}
