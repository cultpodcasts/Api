import { defineConfig } from "vitest/config";

/** Api#394 live proof: opt-in, reads production D1 over the Cloudflare API. Never part of `npm test`. */
export default defineConfig({
	test: {
		include: ["workers/search/harness/**/*.live.ts"],
		environment: "node",
		setupFiles: ["tests/setup-cloudflare-stub.ts"]
	}
});
