/** Calls the search Worker as the api Worker does, and abandons it after `x-wait-ms` (burst.mjs, Api #525). */
export default {
	async fetch(request, env) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), Number(request.headers.get("x-wait-ms")));
		try {
			const response = await env.SEARCH.fetch("https://search/indexes/local/docs/search", {
				method: "POST",
				headers: { "content-type": "application/json", "x-request-id": request.headers.get("x-request-id") },
				body: await request.text(),
				signal: controller.signal
			});
			await response.arrayBuffer();
			const busy = response.headers.has("x-search-busy");
			return new Response(response.status === 200 ? "answered" : busy ? "busy" : `status ${response.status}`);
		} catch (e) {
			if (!controller.signal.aborted) throw e;
			return new Response("abandoned");
		} finally {
			clearTimeout(timer);
		}
	}
};
