/**
 * When two queued URLs are the same link (cultpodcasts/website#880). Deliberately narrow: dismissing a group dismisses
 * every row in it, so two different pages must never share a key. Ignored: http/https, `www.` / `m.`, a trailing slash,
 * the order of query parameters and tracking parameters; for YouTube the form of the video URL and its start time;
 * for Spotify the `si` share id and the `intl-xx` path prefix.
 */
export function signedOutLinkKey(url: string): string {
	let parsed: URL;
	try {
		parsed = new URL(url.trim());
	} catch {
		return url.trim();
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return url.trim();
	}
	const host = parsed.host.replace(/^(www|m)\./, "");
	const youtubeId = youtubeVideoId(host, parsed);
	if (youtubeId) {
		return `youtube:${youtubeId}`;
	}
	const spotify = host === "open.spotify.com";
	const params = [...parsed.searchParams]
		.filter(([name]) => !/^(utm_.*|fbclid|gclid)$/i.test(name) && !(spotify && name === "si"))
		.sort(([a, av], [b, bv]) => `${a}=${av}`.localeCompare(`${b}=${bv}`));
	const path = (spotify ? parsed.pathname.replace(/^\/intl-[a-z-]+(?=\/)/i, "") : parsed.pathname).replace(/\/+$/, "");
	const query = new URLSearchParams(params).toString();
	return `${host}${path}${query ? `?${query}` : ""}${spotify ? "" : parsed.hash}`;
}

/** Embed paths that name a playlist or a channel's live stream, though they are shaped like a video id. */
const NOT_VIDEO_IDS = new Set(["videoseries", "live_stream"]);

/** The video the URL names, else undefined: the URL is then compared by its path and query. */
function youtubeVideoId(host: string, url: URL): string | undefined {
	const candidate = youtubeVideoSegment(host, url);
	return candidate && /^[\w-]{11}$/.test(candidate) && !NOT_VIDEO_IDS.has(candidate) ? candidate : undefined;
}

function youtubeVideoSegment(host: string, url: URL): string | undefined {
	const [first, second] = url.pathname.split("/").filter(Boolean);
	if (host === "youtu.be") {
		return first;
	}
	if (host !== "youtube.com" && host !== "music.youtube.com") {
		return undefined;
	}
	if (first === "watch") {
		return url.searchParams.get("v") || undefined;
	}
	return first === "shorts" || first === "live" || first === "embed" ? second : undefined;
}
