import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { databasesToMigrate, deployProduction, readWranglerConfig, refusal } from "../scripts/deploy-production.mjs";

const root = join(__dirname, "..");
const productionBuild = { WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", WRANGLER_CI_OVERRIDE_NAME: "api" };
const apply = ["d1", "migrations", "apply", "cultpodcasts-api", "--remote"];

const unbound = { d1_databases: [{ binding: "apiDB", database_name: "cultpodcasts-api" }] };
const bound = { d1_databases: [...unbound.d1_databases, { binding: "mcpAuditDB", database_name: "cultpodcasts-mcp-audit" }] };
const applyAudit = ["d1", "migrations", "apply", "cultpodcasts-mcp-audit", "--remote"];

const run = (env: Record<string, string>, statuses: number[] = [], args: string[] = [], config: object = unbound) => {
	const calls: string[][] = [];
	const status = deployProduction(env, args, (command: string[]) => {
		calls.push(command);
		return statuses[calls.length - 1] ?? 0;
	}, () => {}, config);
	return { status, calls };
};

describe("Production deploy applies D1 migrations (#490)", () => {
	it("applies pending migrations before deploying the Worker", () => {
		expect(run(productionBuild)).toEqual({ status: 0, calls: [apply, ["deploy"]] });
	});

	it("also applies the audit migrations before deploying, once mcpAuditDB is bound", () => {
		expect(run(productionBuild, [], [], bound)).toEqual({ status: 0, calls: [apply, applyAudit, ["deploy"]] });
		expect(run(productionBuild, [0, 1], [], bound)).toEqual({ status: 1, calls: [apply, applyAudit] });
	});

	it("migrates and then deploys with the committed wrangler.jsonc, which binds the audit database (#559)", () => {
		const config = readWranglerConfig(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
		expect((config.d1_databases as { binding: string }[]).find((d) => d.binding === "mcpAuditDB")).toEqual({
			binding: "mcpAuditDB",
			database_name: "cultpodcasts-mcp-audit",
			database_id: "8fdf53a2-ce9d-4a56-b77e-6b18b7432565",
			migrations_dir: "migrations-mcp-audit"
		});
		const calls: string[][] = [];
		expect(deployProduction(productionBuild, [], (command: string[]) => (calls.push(command), 0), () => {})).toBe(0);
		expect(calls).toEqual([apply, applyAudit, ["deploy"]]);
	});

	it("reads the committed wrangler.jsonc, whose named environments never add the audit database", () => {
		const config = readWranglerConfig(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
		expect(databasesToMigrate(config)[0]).toBe("cultpodcasts-api");
		for (const env of Object.values(config.env as Record<string, { d1_databases?: { binding: string }[] }>)) {
			expect(env.d1_databases?.map((d) => d.binding) ?? []).not.toContain("mcpAuditDB");
		}
		expect(databasesToMigrate(readWranglerConfig('{ // note\n "d1_databases": [ { "binding": "mcpAuditDB", "database_name": "a//b", }, ], }')))
			.toEqual(["cultpodcasts-api", "a//b"]);
	});

	it("does not deploy when a migration fails", () => {
		expect(run(productionBuild, [1])).toEqual({ status: 1, calls: [apply] });
	});

	it("reports a failed deploy", () => {
		expect(run(productionBuild, [0, 3]).status).toBe(3);
	});

	it.each<[string, Record<string, string>, string[]]>([
		["outside Workers Builds", { WORKERS_CI_BRANCH: "main" }, []],
		["on a PR branch", { ...productionBuild, WORKERS_CI_BRANCH: "feat/x" }, []],
		["with no branch", { WORKERS_CI: "1" }, []],
		["in the api-preview project building main", { ...productionBuild, WRANGLER_CI_OVERRIDE_NAME: "api-preview" }, []],
		["with a wrangler environment argument", productionBuild, ["--env", "preview"]],
		["with CLOUDFLARE_ENV set", { ...productionBuild, CLOUDFLARE_ENV: "preview" }, []]
	])("applies and deploys nothing %s", (_name, env, args) => {
		expect(refusal(env, args)).toBeTruthy();
		expect(run(env, [], args)).toEqual({ status: 1, calls: [] });
	});

	it("is only reached through its own script, never by build or plain deploy", () => {
		const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
		expect(scripts["deploy:production"]).toBe("node ./scripts/deploy-production.mjs");
		expect(scripts.deploy).toBe("wrangler deploy");
		expect(readFileSync(join(root, "build.sh"), "utf8")).not.toContain("migrations");
	});

	it("keeps migrations additive, so the running Worker keeps working", () => {
		for (const dir of ["migrations", "migrations-mcp-audit"]) {
			for (const file of readdirSync(join(root, dir))) {
				const sql = readFileSync(join(root, dir, file), "utf8").replace(/--.*$/gm, "");
				expect(sql, file).not.toMatch(/\b(DROP|RENAME|DELETE\s+FROM|TRUNCATE)\b/i);
			}
		}
	});
});
