// Deploy command for the production `api` Workers Builds project (cultpodcasts/Api#490):
// apply pending `migrations/` to the cultpodcasts-api D1 database (and `migrations-mcp-audit/` to the MCP audit
// database once wrangler.jsonc binds it as mcpAuditDB), then deploy the Worker.
//
// api-preview binds the same database, so this refuses (nothing applied, nothing deployed)
// anywhere other than a Workers Build of `main` for the `api` Worker.
// See docs/d1-api-migrations.md.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATABASE = "cultpodcasts-api";
const AUDIT_BINDING = "mcpAuditDB";

/** wrangler.jsonc as an object: comments and trailing commas removed, strings untouched. */
export function readWranglerConfig(text) {
	const json = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ""));
	return JSON.parse(json.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (m) => (m === "," ? "" : m)));
}

/** The databases to migrate, in order: the api database, then the audit database when production `api` binds it. */
export function databasesToMigrate(config) {
	const audit = (config.d1_databases ?? []).find((d) => d.binding === AUDIT_BINDING);
	return audit ? [DATABASE, audit.database_name] : [DATABASE];
}

const committedConfig = () =>
	readWranglerConfig(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "wrangler.jsonc"), "utf8"));

/** Why this is not the production build, or null when it is. */
export function refusal(env, args) {
	if (env.WORKERS_CI !== "1") return "this is not a Cloudflare Workers Build";
	if (env.WORKERS_CI_BRANCH !== "main") return `the branch is '${env.WORKERS_CI_BRANCH ?? ""}', not 'main'`;
	// Set by Workers Builds to the project's Worker name. api-preview also builds `main`.
	if (env.WRANGLER_CI_OVERRIDE_NAME && env.WRANGLER_CI_OVERRIDE_NAME !== "api") {
		return `the build is for Worker '${env.WRANGLER_CI_OVERRIDE_NAME}', not 'api'`;
	}
	if (args.length > 0) return "arguments are not accepted (an --env would deploy something else)";
	if (env.CLOUDFLARE_ENV) return "CLOUDFLARE_ENV selects a non-production environment";
	return null;
}

export function deployProduction(env, args, wrangler, log = console.error, config = committedConfig()) {
	const reason = refusal(env, args);
	if (reason) {
		log(`deploy:production refused: ${reason}. Nothing was applied or deployed.`);
		return 1;
	}

	for (const database of databasesToMigrate(config)) {
		const migrated = wrangler(["d1", "migrations", "apply", database, "--remote"]);
		if (migrated !== 0) {
			log(`deploy:production stopped: applying D1 migrations to ${database} failed, so the Worker was not deployed.`);
			return migrated;
		}
	}

	return wrangler(["deploy"]);
}

function runWrangler(command) {
	const require = createRequire(import.meta.url);
	const bin = join(dirname(require.resolve("wrangler/package.json")), "bin", "wrangler.js");
	return spawnSync(process.execPath, [bin, ...command], { stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(deployProduction(process.env, process.argv.slice(2), runWrangler));
}
