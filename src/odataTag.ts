/**
 * The `odata` tagged template for search filters (cultpodcasts/Api#469). It behaves as the one in
 * `@azure/search-documents` does, without the dependency:
 *
 * - a string value has its quotes doubled and is wrapped in quotes, unless the template text before it already ends
 *   with a quote;
 * - null and undefined become the OData `null`;
 * - any other value is written as it is, so only pass numbers and booleans.
 */
export function odata(strings: TemplateStringsArray, ...values: unknown[]): string {
	return strings.reduce((filter, text, i) => filter + literal(values[i - 1], strings[i - 1]) + text);
}

function literal(value: unknown, textBefore: string): string {
	if (value === null || value === undefined) return "null";
	if (typeof value !== "string") return String(value);
	const escaped = value.replace(/'/g, "''");
	return textBefore.trim().endsWith("'") ? escaped : `'${escaped}'`;
}
