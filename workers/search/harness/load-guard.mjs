/**
 * Confirm guard for the SP-3.3 load test (cultpodcasts/Api#229).
 *
 * The load test replays browse and free-text searches at concurrency against whatever
 * `SEARCH_LOAD_URL` points at. Both public hosts can reach the PRODUCTION D1 search database:
 * api.cultpodcasts.com samples a share of searches into it (shadow soak) and api-preview can read
 * it whenever its build serves D1. The 1 Dec 2026 overload burst came from an unguarded run. So a
 * run against any host that is not local needs an explicit `SEARCH_LOAD_CONFIRM=<that host>`.
 */

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const PRODUCTION_D1_HOSTS = new Set(["api-preview.cultpodcasts.com", "api.cultpodcasts.com"]);

/** @param {string} url */
export function loadTestHost(url) {
	try {
		return new URL(url).host.toLowerCase();
	} catch {
		return null;
	}
}

/**
 * @param {string} url the POST target
 * @param {Record<string, string | undefined>} env process.env-like
 * @returns {{ ok: true, host: string, confirmed: boolean } | { ok: false, host: string | null, message: string }}
 */
export function checkLoadTestConfirm(url, env) {
	const host = loadTestHost(url);
	if (!host) {
		return { ok: false, host: null, message: `SEARCH_LOAD_URL is not a valid URL: ${url}` };
	}
	const hostname = host.replace(/:\d+$/, "");
	if (LOCAL_HOSTS.has(hostname) || LOCAL_HOSTS.has(host)) {
		return { ok: true, host, confirmed: false };
	}
	const confirm = env.SEARCH_LOAD_CONFIRM?.trim().toLowerCase();
	if (confirm === host) {
		return { ok: true, host, confirmed: true };
	}
	const lines = [`Refusing to run the load test against ${host} without confirmation.`];
	if (PRODUCTION_D1_HOSTS.has(host)) {
		lines.push(
			"api-preview (api-preview.cultpodcasts.com) and production (api.cultpodcasts.com) can BOTH hit the PRODUCTION D1 search database:",
			"production samples searches into it (shadow soak), and api-preview reads it whenever its build serves D1.",
			"An unguarded load test caused the 1 Dec 2026 overload burst (Api#229)."
		);
	} else {
		lines.push("Only localhost targets run without confirmation; check this host does not read the production D1 search database.");
	}
	lines.push(`If you mean it, re-run with SEARCH_LOAD_CONFIRM=${host}`);
	return { ok: false, host, message: lines.join("\n") };
}
