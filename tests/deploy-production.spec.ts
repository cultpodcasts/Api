import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { deployProduction, refusal } from "../scripts/deploy-production.mjs";

const root = join(__dirname, "..");
const productionBuild = { WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", WRANGLER_CI_OVERRIDE_NAME: "api" };
const apply = ["d1", "migrations", "apply", "cultpodcasts-api", "--remote"];

const run = (env: Record<string, string>, statuses: number[] = [], args: string[] = []) => {
	const calls: string[][] = [];
	const status = deployProduction(env, args, (command: string[]) => {
		calls.push(command);
		return statuses[calls.length - 1] ?? 0;
	}, () => {});
	return { status, calls };
};

describe("Production deploy applies D1 migrations (#490)", () => {
	it("applies pending migrations before deploying the Worker", () => {
		expect(run(productionBuild)).toEqual({ status: 0, calls: [apply, ["deploy"]] });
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
		for (const file of readdirSync(join(root, "migrations"))) {
			const sql = readFileSync(join(root, "migrations", file), "utf8").replace(/--.*$/gm, "");
			expect(sql, file).not.toMatch(/\b(DROP|RENAME|DELETE\s+FROM|TRUNCATE)\b/i);
		}
	});
});
