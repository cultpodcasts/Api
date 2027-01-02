import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc } from "./jsonc";
// @ts-ignore - plain .mjs CLI helpers
import { AUTH0_PROTECTED_RESOURCE_TYPES, findCreates, findForbiddenChanges, findForgets, parseArgs, STACKS } from "../infra/terraform/scripts/plan-guard.mjs";
// @ts-ignore - plain .mjs CLI helpers
import { AUTH0_PREVIEW_PLAN_MARKER, PLAN_MARKER, PREVIEW_PLAN_MARKER } from "../infra/terraform/scripts/sticky-plan-comment.mjs";
// @ts-ignore - plain .mjs CLI helpers
import { readCloudBlock } from "../infra/terraform/scripts/hcp-workspace-check.mjs";

/**
 * Auth0 search-index write access in Terraform (cultpodcasts/Api#284): the write:search-index
 * permission, Search Indexer role, writer M2M app and grant, per tenant, and their pipeline.
 * Terraform and workflow files are read as data (HCL / YAML), never production TypeScript.
 */

const root = process.cwd();
function readTf(dir: string): string {
	const abs = resolve(root, dir);
	return readdirSync(abs)
		.filter((f) => f.endsWith(".tf"))
		.map((f) => readFileSync(resolve(abs, f), "utf8"))
		.join("\n");
}
const moduleTf = readTf("infra/terraform/modules/auth0-search-index-writer");
const mcpReadTf = readTf("infra/terraform/modules/auth0-mcp-read");
const productionTf = readTf("infra/terraform/auth0/production");
const previewTf = readTf("infra/terraform/auth0/preview");
const allTf = [moduleTf, productionTf, previewTf].join("\n");
const workflow = readFileSync(resolve(root, ".github/workflows/auth0-stack.yml"), "utf8");
const searchWorkflow = readFileSync(resolve(root, ".github/workflows/search-stack.yml"), "utf8");
const guardScript = resolve(root, "infra/terraform/scripts/plan-guard.mjs");

const MODULE_RESOURCES = [
	["auth0_resource_server_scope", "write_search_index"],
	["auth0_role", "search_indexer"],
	["auth0_role_permission", "search_indexer_write_search_index"],
	["auth0_client", "search_index_writer"],
	["auth0_client_credentials", "search_index_writer"],
	["auth0_client_grant", "search_index_writer"]
] as const;

/** The body of one `resource "type" "name" { … }` block (up to the next top-level block). */
function resourceBlock(type: string, name: string): string {
	const start = moduleTf.indexOf(`resource "${type}" "${name}" {`);
	expect(start, `${type}.${name}`).toBeGreaterThan(-1);
	const rest = moduleTf.slice(start);
	const end = rest.indexOf("\n}\n");
	return rest.slice(0, end + 2);
}

function plan(...changes: { type: string; address?: string; actions: string[] }[]) {
	return {
		format_version: "1.2",
		resource_changes: changes.map((c) => ({
			address: c.address ?? `module.search_index_writer.${c.type}.this`,
			type: c.type,
			change: { actions: c.actions }
		}))
	};
}

const auth0 = STACKS.auth0;

describe("plan guard, --stack=auth0", () => {
	it.each(MODULE_RESOURCES.map(([type]) => [type]))("never allows deleting or replacing %s", (type) => {
		expect(AUTH0_PROTECTED_RESOURCE_TYPES).toContain(type);
		for (const actions of [["delete"], ["delete", "create"], ["create", "delete"]]) {
			const forbidden = findForbiddenChanges(plan({ type, actions }), auth0);
			expect(forbidden, actions.join(",")).toHaveLength(1);
			expect(forbidden[0].reason).toMatch(actions.length === 1 ? /DESTROYED/ : /REPLACED/);
		}
	});

	it("also protects the Api itself and bulk scope/permission resources, should anyone add them", () => {
		for (const type of ["auth0_resource_server", "auth0_resource_server_scopes", "auth0_role_permissions"]) {
			expect(findForbiddenChanges(plan({ type, actions: ["delete"] }), auth0), type).toHaveLength(1);
		}
	});

	it("allows creates (first apply, rebuild from scratch), updates and forgets", () => {
		const p = plan(
			...MODULE_RESOURCES.map(([type]) => ({ type, actions: ["create"] })),
			{ type: "auth0_client", actions: ["update"] },
			{ type: "auth0_role", address: "auth0_role.old", actions: ["forget"] }
		);
		expect(findForbiddenChanges(p, auth0)).toEqual([]);
		expect(findForgets(p, auth0.protectedTypes)).toEqual(["auth0_role.old"]);
	});

	it("lists creates of the warned types only", () => {
		const p = plan(
			{ type: "auth0_client", actions: ["create"] },
			{ type: "auth0_role", actions: ["create"] },
			{ type: "auth0_client_grant", actions: ["update"] }
		);
		expect(findCreates(p, auth0.createWarnedTypes)).toEqual(["module.search_index_writer.auth0_client.this"]);
		expect(STACKS.search.createWarnedTypes).toBeUndefined();
	});

	it("the search profile is unchanged: Auth0 types are not its concern, D1 create still guarded", () => {
		expect(findForbiddenChanges(plan({ type: "auth0_client", actions: ["delete"] }))).toEqual([]);
		expect(findForbiddenChanges(plan({ type: "cloudflare_d1_database", actions: ["create"] }))).toHaveLength(1);
	});

	it("parses --stack and rejects an unknown stack, a repeated --stack, and --allow-d1-create outside search", () => {
		expect(parseArgs(["p.json"])).toEqual({ file: "p.json", stack: "search", allowD1Create: false, unknown: [] });
		expect(parseArgs(["p.json", "--stack=auth0"])).toEqual({ file: "p.json", stack: "auth0", allowD1Create: false, unknown: [] });
		expect(parseArgs(["p.json", "--stack=nope"]).unknown).toEqual(["--stack=nope"]);
		expect(parseArgs(["p.json", "--stack=auth0", "--stack=search"]).unknown).toHaveLength(2);
		expect(parseArgs(["p.json", "--stack=auth0", "--allow-d1-create"]).unknown).toEqual(["--allow-d1-create"]);
	});

	it("CLI: exit 1 for an Auth0 client replace, 0 for creates, 2 for bad flags", () => {
		const dir = mkdtempSync(join(tmpdir(), "plan-guard-auth0-"));
		const replace = join(dir, "replace.json");
		const create = join(dir, "create.json");
		writeFileSync(replace, JSON.stringify(plan({ type: "auth0_client", actions: ["delete", "create"] })));
		writeFileSync(create, JSON.stringify(plan(...MODULE_RESOURCES.map(([type]) => ({ type, actions: ["create"] })))));
		const run = (...args: string[]) => spawnSync(process.execPath, [guardScript, ...args], { encoding: "utf8" });
		const refused = run(replace, "--stack=auth0");
		expect(refused.status).toBe(1);
		expect(refused.stderr).toMatch(/REPLACED[\s\S]*Auth0/);
		const created = run(create, "--stack=auth0");
		expect(created.status).toBe(0);
		// A client or grant create is allowed but annotated: on an established tenant it means drift.
		const warnings = created.stdout.split("\n").filter((l) => l.startsWith("::warning") && l.includes("will be CREATED"));
		expect(warnings).toHaveLength(2);
		expect(warnings.join("\n")).toMatch(/auth0_client\.this[\s\S]*auth0_client_grant\.this/);
		// Without --stack the search profile runs, which does not protect Auth0 types.
		expect(run(replace).status).toBe(0);
		expect(run(create, "--stack=bogus").status).toBe(2);
		expect(run(create, "--stack=auth0", "--allow-d1-create").status).toBe(2);
	});
});

describe("Auth0 Terraform: one module, one root per tenant", () => {
	it("the module declares exactly the permission, role, role permission, client, credentials and grant, all prevent_destroy", () => {
		const declared = [...moduleTf.matchAll(/^resource "([a-z0-9_]+)" "([a-z0-9_]+)"/gm)].map((m) => [m[1], m[2]]);
		expect(declared).toEqual(MODULE_RESOURCES.map(([t, n]) => [t, n]));
		for (const [type, name] of MODULE_RESOURCES) {
			expect(resourceBlock(type, name), `${type}.${name}`).toMatch(/lifecycle\s*\{\s*prevent_destroy\s*=\s*true\s*\}/);
		}
	});

	it("references the existing Api by identifier: no auth0_resource_server resource or data source, and the only import is the post-login action", () => {
		expect(allTf).not.toMatch(/(resource|data) "auth0_resource_server"\s/);
		for (const tf of [productionTf, previewTf]) {
			const imports = [...tf.matchAll(/^import\s*\{\s*to\s*=\s*(\S+)/gm)].map((m) => m[1]);
			expect(imports).toEqual(["module.user_roles_action.auth0_action.user_roles"]);
		}
		for (const [type, name] of [
			["auth0_resource_server_scope", "write_search_index"],
			["auth0_role_permission", "search_indexer_write_search_index"]
		]) {
			expect(resourceBlock(type, name)).toMatch(/resource_server_identifier\s*=\s*var\.api_identifier/);
		}
		expect(resourceBlock("auth0_client_grant", "search_index_writer")).toMatch(/audience\s*=\s*var\.api_identifier/);
	});

	it("the permission is write:search-index and curate plays no part", () => {
		expect(moduleTf).toMatch(/permission\s*=\s*"write:search-index"/);
		expect(resourceBlock("auth0_resource_server_scope", "write_search_index")).toMatch(/scope\s*=\s*local\.permission/);
		expect(allTf).not.toMatch(/curate/);
	});

	it("the role is 'Search Indexer', holds the permission, and is assigned to nobody", () => {
		expect(resourceBlock("auth0_role", "search_indexer")).toMatch(/name\s*=\s*"Search Indexer"/);
		expect(resourceBlock("auth0_role_permission", "search_indexer_write_search_index")).toMatch(
			/role_id\s*=\s*auth0_role\.search_indexer\.id[\s\S]*permission\s*=\s*auth0_resource_server_scope\.write_search_index\.scope/
		);
		expect(allTf).not.toMatch(/auth0_user_roles|auth0_user_role\b|auth0_role_permissions/);
	});

	it("least privilege: an M2M-only client whose grant names exactly one scope", () => {
		const client = resourceBlock("auth0_client", "search_index_writer");
		expect(client).toMatch(/app_type\s*=\s*"non_interactive"/);
		expect(client).toMatch(/grant_types\s*=\s*\["client_credentials"\]/);
		expect(client).not.toMatch(/callbacks|allowed_origins|web_origins/);
		const grant = resourceBlock("auth0_client_grant", "search_index_writer");
		expect(grant).toMatch(/client_id\s*=\s*auth0_client\.search_index_writer\.client_id/);
		expect(grant).toMatch(/scopes\s*=\s*\[auth0_resource_server_scope\.write_search_index\.scope\]/);
		expect(grant).toMatch(/subject_type\s*=\s*"client"/);
		expect(grant).not.toMatch(/allow_all_scopes/);
	});

	it("Auth0 generates the writer's secret; it is only ever a sensitive output", () => {
		expect(resourceBlock("auth0_client_credentials", "search_index_writer")).toMatch(/authentication_method\s*=\s*"client_secret_post"/);
		expect(allTf).not.toMatch(/client_secret_wo|client_secret\s*=\s*"/);
		for (const tf of [moduleTf, productionTf, previewTf]) {
			expect(tf).toMatch(/output "client_secret"\s*\{[^}]*sensitive\s*=\s*true/);
		}
	});

	it.each([
		["production", productionTf, "cultpodcasts-auth0"],
		["preview", previewTf, "cultpodcasts-auth0-preview"]
	])("%s: state in HCP org cultpodcasts, workspace %s", (_name, tf, workspace) => {
		expect(readCloudBlock(tf)).toEqual({ organization: "cultpodcasts", workspace });
		expect(tf).toMatch(/source\s*=\s*"\.\.\/\.\.\/modules\/auth0-search-index-writer"/);
		expect(tf).toMatch(/api_identifier\s*=\s*var\.api_identifier/);
		expect(tf).toMatch(/variable "api_identifier"\s*\{[\s\S]*?default\s*=\s*"https:\/\/api\.cultpodcasts\.com\/"/);
	});

	it("never freedomtimes, S3 or R2 state", () => {
		expect(allTf).not.toMatch(/organization\s*=\s*"freedomtimes"|backend "s3"|r2\.cloudflarestorage\.com/);
	});

	it("takes the management credentials from variables (the secret ones sensitive), never literals", () => {
		for (const tf of [productionTf, previewTf]) {
			expect(tf).toMatch(/provider "auth0"\s*\{\s*domain\s*=\s*var\.auth0_domain\s*client_id\s*=\s*var\.auth0_client_id\s*client_secret\s*=\s*var\.auth0_client_secret\s*\}/);
			for (const v of ["auth0_client_id", "auth0_client_secret"]) {
				expect(tf).toMatch(new RegExp(`variable "${v}"\\s*\\{[^}]*sensitive\\s*=\\s*true`));
			}
		}
		expect(allTf).not.toMatch(/\.auth0\.com"|api_token\s*=/);
	});

	it("both roots pin the same provider and ship a lock file", () => {
		for (const dir of ["production", "preview"]) {
			const lock = readFileSync(resolve(root, `infra/terraform/auth0/${dir}/.terraform.lock.hcl`), "utf8");
			expect(lock).toContain('provider "registry.terraform.io/auth0/auth0"');
		}
		expect(allTf.match(/source\s*=\s*"auth0\/auth0"/g)).toHaveLength(3);
	});
});

describe("Auth0 post-login action User-Roles (cultpodcasts/Api#549)", () => {
	const dir = "infra/terraform/auth0/modules/user-roles-action";
	const actionTf = readTf(dir);
	const source = readFileSync(resolve(root, dir, "user-roles.js"), "utf8");
	const NAMESPACE = "https://api.cultpodcasts.com";

	async function login(event: unknown) {
		const exported: { onExecutePostLogin?: (e: unknown, a: unknown) => Promise<void> } = {};
		new Function("exports", source)(exported);
		const idToken: Record<string, unknown> = {};
		const accessToken: Record<string, unknown> = {};
		await exported.onExecutePostLogin!(event, {
			idToken: { setCustomClaim: (k: string, v: unknown) => (idToken[k] = v) },
			accessToken: { setCustomClaim: (k: string, v: unknown) => (accessToken[k] = v) }
		});
		return { idToken, accessToken };
	}

	it("puts the roles on both tokens, as before, when the sign-in has authorization", async () => {
		const out = await login({ authorization: { roles: ["Curator"] }, user: {} });
		expect(out.idToken).toEqual({ [`${NAMESPACE}/roles`]: ["Curator"] });
		expect(out.accessToken).toEqual({ [`${NAMESPACE}/roles`]: ["Curator"] });
	});

	it("sets nothing when there is no authorization and no supervisors", async () => {
		expect(await login({ user: {} })).toEqual({ idToken: {}, accessToken: {} });
	});

	it("puts the supervisors on the access token only", async () => {
		const out = await login({ user: { app_metadata: { supervisorIds: ["auth0|one", "auth0|two"] } } });
		expect(out.accessToken).toEqual({ [`${NAMESPACE}/supervisors`]: ["auth0|one", "auth0|two"] });
		expect(out.idToken).toEqual({});
	});

	it.each([[undefined], [[]], ["auth0|one"], [["auth0|one", 2]], [{}]])(
		"leaves the supervisors claim off when supervisorIds is %j",
		async (supervisorIds) => {
			const out = await login({ user: { app_metadata: { supervisorIds } } });
			expect(out.accessToken).toEqual({});
		}
	);

	it("puts the display name Jon set, trimmed, on the access token only", async () => {
		const out = await login({ user: { app_metadata: { displayName: "  Sample Curator " } } });
		expect(out.accessToken).toEqual({ [`${NAMESPACE}/display_name`]: "Sample Curator" });
		expect(out.idToken).toEqual({});
	});

	it.each([[undefined], [null], [""], ["   "], [42], [["Sample Curator"]]])(
		"leaves the display name claim off when displayName is %j, never using the account name, nickname or email",
		async (displayName) => {
			const user = { name: "Account Name", nickname: "nick", email: "someone@example.test", app_metadata: { displayName } };
			expect(await login({ user })).toEqual({ idToken: {}, accessToken: {} });
		}
	);

	it("manages the existing action on post-login v3 and Node 22, never its binding, secrets or a second action", () => {
		expect([...actionTf.matchAll(/^resource "([a-z0-9_]+)"/gm)].map((m) => m[1])).toEqual(["auth0_action"]);
		expect(actionTf).toMatch(/name\s*=\s*"User-Roles"/);
		expect(actionTf).toMatch(/runtime\s*=\s*"node22"/);
		expect(actionTf).toMatch(/id\s*=\s*"post-login"\s*version\s*=\s*"v3"/);
		expect(actionTf).toMatch(/prevent_destroy\s*=\s*true/);
		expect(allTf + actionTf).not.toMatch(/resource "auth0_trigger_actions?"/);
		expect(actionTf).not.toMatch(/^\s*(secrets|secrets_wo|dependencies)\b/m);
	});

	it("each tenant imports its own action id", () => {
		expect(previewTf).toContain('id = "3f19a2b6-c47b-4b5a-a44e-c710a6412a28"');
		expect(productionTf).toContain('id = "4721c7a5-c6f8-46b9-8ef1-8abba06f4b97"');
	});
});

describe("Auth0 stack workflow", () => {
	function job(name: string): string {
		const start = workflow.indexOf(`\n  ${name}:\n`);
		expect(start, `job ${name}`).toBeGreaterThan(-1);
		const rest = workflow.slice(start + 1);
		const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
		return next === -1 ? rest : rest.slice(0, next + 1);
	}

	it("never destroys and never prints outputs (the writer's secret is in state)", () => {
		expect(workflow).not.toMatch(/terraform\s+(-chdir=\S+\s+)?destroy|-destroy\b/);
		expect(workflow).not.toMatch(/terraform\s+-chdir=\S+\s+output|\boutput -(json|raw)/);
	});

	it("preview applies the STAGING root on same-repo PRs only, in cloudflare-preview", () => {
		const j = job("preview");
		expect(j).toContain("github.event_name == 'pull_request'");
		expect(j).toContain("github.event.pull_request.head.repo.full_name == github.repository");
		expect(j).toMatch(/environment:\s*cloudflare-preview/);
		expect(j).toContain("TF_DIR: infra/terraform/auth0/preview");
		expect(j).not.toContain("auth0/production");
	});

	it("production applies only on main, behind cloudflare-production", () => {
		const j = job("apply");
		expect(j).toMatch(/environment:\s*cloudflare-production/);
		expect(j).toContain("github.ref == 'refs/heads/main'");
		expect(j).toContain("TF_DIR: infra/terraform/auth0/production");
		expect(j).not.toContain("pull_request");
		expect(workflow.match(/environment:\s*cloudflare-production/g)).toHaveLength(1);
		expect(workflow.match(/environment:\s*cloudflare-preview/g)).toHaveLength(1);
	});

	it.each([["preview"], ["apply"]])("%s: secrets check, then HCP check, init, plan, guard (--stack=auth0), apply of the saved plan", (name) => {
		const j = job(name);
		const order = [
			"Auth0 bootstrap secrets present",
			"hcp-workspace-check.mjs",
			"init -lock-timeout=5m",
			"plan -lock-timeout=5m -out=tfplan",
			'plan-guard.mjs "$RUNNER_TEMP/plan.json" --stack=auth0',
			"apply -lock-timeout=5m -input=false tfplan"
		].map((s) => j.indexOf(s));
		for (const i of order) expect(i).toBeGreaterThan(-1);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		for (const v of ["TF_AUTH0_DOMAIN", "TF_AUTH0_CLIENT_ID", "TF_AUTH0_CLIENT_SECRET"]) {
			expect(j).toContain(`secrets.${v} }}`);
			expect(j).toContain(` ${v}"`);
		}
		expect(j).toMatch(/\*\.auth0\.com\) ;;/);
		expect(j).toMatch(/missing="\$missing TF_AUTH0_CLIENT_SECRET"[\s\S]*exit 1/);
	});

	it("the TF_AUTH0_* secrets are used only in the two environment jobs; readiness fails if they are repo secrets", () => {
		for (const v of ["TF_AUTH0_DOMAIN", "TF_AUTH0_CLIENT_ID", "TF_AUTH0_CLIENT_SECRET"]) {
			const all = workflow.match(new RegExp(`secrets\\.${v}\\b`, "g"))?.length ?? 0;
			const inJobs = ["preview", "apply"].reduce((n, name) => n + (job(name).match(new RegExp(`secrets\\.${v}\\b`, "g"))?.length ?? 0), 0);
			expect(inJobs, v).toBe(2);
			expect(all - inJobs, v).toBe(1);
			expect(job("readiness")).toContain(`secrets.${v} }}`);
		}
		expect(job("readiness")).toMatch(/OUTSIDE_ENVIRONMENT[\s\S]*fail=1[\s\S]*exit "\$fail"/);
	});

	it("readiness fails clearly when the HCP token or the environments are missing, and checks cloudflare-preview exists first", () => {
		const r = job("readiness");
		expect(r).toMatch(/TF_TOKEN_APP_TERRAFORM_IO is missing/);
		expect(r).toContain('gh api "repos/$REPO/environments/cloudflare-preview"');
		expect(r).toMatch(/required_reviewers[\s\S]*fail=1/);
		expect(r).toMatch(/if ! reviewers=\$\(gh api [\s\S]*?2>\/dev\/null\); then\s+reviewers=0\s+fi/);
		expect(r).not.toContain("|| echo 0");
		expect(job("preview")).toContain("needs: [validate, readiness]");
		expect(job("apply")).toContain("needs: [validate, readiness]");
	});

	it("one apply at a time per tenant, never cancelled", () => {
		expect(workflow).not.toMatch(/^concurrency:/m);
		expect(job("preview")).toMatch(/group:\s*auth0-stack-preview\s*\n\s*cancel-in-progress:\s*false/);
		expect(job("apply")).toMatch(/group:\s*auth0-stack-production\s*\n\s*cancel-in-progress:\s*false/);
	});

	it("keeps its own sticky plan comment, separate from the search plans", () => {
		expect(new Set([PLAN_MARKER, PREVIEW_PLAN_MARKER, AUTH0_PREVIEW_PLAN_MARKER]).size).toBe(3);
		expect(job("preview")).toContain(`sticky-plan-comment.mjs "$PR" "$RUNNER_TEMP/plan.md" "${AUTH0_PREVIEW_PLAN_MARKER}"`);
		expect(job("preview")).toContain(`echo "${AUTH0_PREVIEW_PLAN_MARKER}"`);
	});

	it("validates both roots without credentials", () => {
		expect(job("validate")).toMatch(/for dir in "\$TF_DIR_PRODUCTION" "\$TF_DIR_PREVIEW"/);
		expect(workflow).toContain("TF_DIR_PRODUCTION: infra/terraform/auth0/production");
		expect(workflow).toContain("TF_DIR_PREVIEW: infra/terraform/auth0/preview");
		expect(job("validate")).not.toContain("secrets.");
	});

	it("pins every third-party action to a commit SHA", () => {
		const uses = [...workflow.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
		expect(uses.length).toBeGreaterThan(0);
		for (const u of uses) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
	});

	it("the search stack workflow ignores the Auth0 folders (no search redeploy or approval for an Auth0-only change)", () => {
		for (const p of ['"!infra/terraform/auth0/**"', '"!infra/terraform/modules/auth0-search-index-writer/**"', '"!infra/terraform/modules/auth0-mcp-read/**"']) {
			expect(searchWorkflow.split(p).length - 1, p).toBe(2);
			// After the include it negates, or GitHub would re-include it.
			expect(searchWorkflow.indexOf(p)).toBeGreaterThan(searchWorkflow.indexOf('"infra/terraform/**"'));
		}
	});
});

describe("Auth0 Terraform: MCP read module (read:mcp, cultpodcasts/Api#359)", () => {
	// In declaration order in modules/auth0-mcp-read/main.tf.
	const MCP_RESOURCES = [
		["auth0_resource_server_scope", "read_mcp"],
		["auth0_role", "mcp_reader"],
		["auth0_role_permission", "mcp_reader_read_mcp"],
		["auth0_resource_server_scope", "use_mcp"],
		["auth0_resource_server", "mcp"],
		["auth0_resource_server_scope", "mcp_use_mcp"],
		["auth0_resource_server_scope", "mcp_admin"],
		["auth0_role", "mcp_connector"],
		["auth0_role_permission", "mcp_connector_use_mcp"],
		["auth0_role_permission", "mcp_connector_mcp_use_mcp"],
		["auth0_role_permission", "mcp_connector_mcp_admin"],
		["auth0_client", "mcp_connector"],
		["auth0_client_credentials", "mcp_connector"],
		["auth0_client_grant", "mcp_connector"],
		["auth0_resource_server", "mcp_preview_host"],
		["auth0_resource_server_scope", "preview_host_use_mcp"],
		["auth0_resource_server_scope", "preview_host_admin"],
		["auth0_role_permission", "preview_host_use_mcp"],
		["auth0_role_permission", "preview_host_admin"],
		["auth0_client_grant", "mcp_connector_preview_host"],
		["auth0_resource_server_scope", "mcp_curate"],
		["auth0_resource_server_scope", "mcp_curate_supervised"],
		["auth0_role", "mcp_supervised_curator"],
		["auth0_role_permission", "mcp_supervised_use_mcp"],
		["auth0_role_permission", "mcp_supervised_curate"],
		["auth0_role_permission", "mcp_supervised_curate_supervised"],
		["auth0_resource_server_scope", "preview_host_curate"],
		["auth0_resource_server_scope", "preview_host_curate_supervised"],
		["auth0_role_permission", "preview_host_supervised_use_mcp"],
		["auth0_role_permission", "preview_host_supervised_curate"],
		["auth0_role_permission", "preview_host_supervised_curate_supervised"],
		["auth0_client", "mcp_read"],
		["auth0_client_credentials", "mcp_read"],
		["auth0_client_grant", "mcp_read"]
	];
	const block = (type: string, name: string): string => {
		const start = mcpReadTf.indexOf(`resource "${type}" "${name}"`);
		expect(start, `${type}.${name}`).toBeGreaterThanOrEqual(0);
		const next = mcpReadTf.indexOf("\nresource ", start + 1);
		return mcpReadTf.slice(start, next === -1 ? undefined : next);
	};

	const grantedScopes = (grant: string): string[] =>
		[...grant.match(/scopes\s*=\s*\[[\s\S]*?\]\s*lifecycle/)![0].matchAll(/auth0_resource_server_scope\.([a-z_]+)/g)].map((m) => m[1]);

	it("both MCP APIs keep role-based access control enforced, and put the permissions in the token", () => {
		for (const name of ["mcp", "mcp_preview_host"]) {
			const api = block("auth0_resource_server", name);
			expect(api, name).toMatch(/enforce_policies\s*=\s*true/);
			expect(api, name).toMatch(/token_dialect\s*=\s*"access_token_authz"/);
		}
	});

	it("MCP Supervised Curator (Api#549) holds use:mcp, curate and curate:supervised on each MCP API, and never admin", () => {
		expect(block("auth0_role", "mcp_supervised_curator")).toMatch(/name\s*=\s*"MCP Supervised Curator"/);
		const held = [...mcpReadTf.matchAll(/^resource "auth0_role_permission" "([a-z_]+)" \{[^]*?^\}/gm)]
			.filter((m) => /role_id\s*=\s*auth0_role\.mcp_supervised_curator\.id/.test(m[0]))
			.map((m) => m[0].match(/permission\s*=\s*auth0_resource_server_scope\.([a-z_]+)/)![1]);
		expect(held).toEqual([
			"mcp_use_mcp",
			"mcp_curate",
			"mcp_curate_supervised",
			"preview_host_use_mcp",
			"preview_host_curate",
			"preview_host_curate_supervised"
		]);
		expect(grantedScopes(block("auth0_client_grant", "mcp_connector_preview_host"))).toEqual([
			"preview_host_use_mcp",
			"preview_host_admin",
			"preview_host_curate",
			"preview_host_curate_supervised"
		]);
		expect(mcpReadTf).toMatch(/variable "mcp_supervised_agent_callbacks"\s*\{[\s\S]*?default\s*=\s*\[\]/);
	});

	it("declares exactly these resources, all prevent_destroy, and the only auth0_resource_server is the new MCP audience (never the Api)", () => {
		const declared = [...mcpReadTf.matchAll(/^resource "([a-z0-9_]+)" "([a-z0-9_]+)"/gm)].map((m) => [m[1], m[2]]);
		expect(declared).toEqual(MCP_RESOURCES);
		for (const [type, name] of MCP_RESOURCES) {
			expect(block(type, name), `${type}.${name}`).toMatch(/lifecycle\s*\{[^}]*prevent_destroy\s*=\s*true/);
		}
		expect([...mcpReadTf.matchAll(/(resource|data) "auth0_resource_server"\s+"([a-z_]+)"/g)].map((m) => m[2])).toEqual(["mcp", "mcp_preview_host"]);
		expect(block("auth0_resource_server", "mcp")).toMatch(/identifier\s*=\s*local\.mcp_identifier/);
		expect(mcpReadTf).toMatch(/mcp_identifier\s*=\s*coalesce\(var\.mcp_identifier, "\$\{trimsuffix\(var\.api_identifier, "\/"\)\}\/mcp"\)/);
	});

	it("the api-preview MCP API is staging only: every resource is counted off the preview variable, which only the preview root sets", () => {
		for (const [type, name] of MCP_RESOURCES.filter(([, n]) => n.includes("preview_host"))) {
			expect(block(type, name), name).toMatch(/count\s*=\s*local\.preview_host_count/);
		}
		expect(mcpReadTf).toMatch(/preview_host_count\s*=\s*var\.preview_host_mcp_identifier == null \? 0 : 1/);
		expect(mcpReadTf).toMatch(/variable "preview_host_mcp_identifier"\s*\{[\s\S]*?default\s*=\s*null/);
		expect(readTf("infra/terraform/auth0/production")).not.toMatch(/preview_host_mcp_identifier|api-preview\.cultpodcasts\.com\/mcp/);
		const identifier = readTf("infra/terraform/auth0/preview").match(/preview_host_mcp_identifier\s*=\s*"([^"]+)"/)![1];
		const wrangler = parseJsonc(readFileSync(resolve(root, "wrangler.jsonc"), "utf8")) as any;
		expect(wrangler.env.preview.vars.auth0McpAudience).toBe(identifier);
		expect(wrangler.vars?.auth0McpAudience).toBeUndefined();
	});

	it("the permission is read:mcp, the client is M2M and the grant names exactly [read:mcp]", () => {
		expect(mcpReadTf).toMatch(/permission\s*=\s*"read:mcp"/);
		// Pin the actual permission strings (comments stripped), not a substring over prose.
		const code = mcpReadTf.replace(/^\s*#.*$/gm, "").replace(/^resource "[^"]+" "[^"]+"/gm, "resource");
		const permissionLiterals = [...code.matchAll(/"((?:read|write|curate|admin)[a-z:_-]*)"/g)].map((m) => m[1]);
		expect(permissionLiterals.every((v) => v === "read:mcp" || v === "use:mcp" || v === "admin" || v === "curate" || v === "curate:supervised"), JSON.stringify(permissionLiterals)).toBe(true);
		const client = block("auth0_client", "mcp_read");
		expect(client).toMatch(/app_type\s*=\s*"non_interactive"/);
		expect(client).toMatch(/grant_types\s*=\s*\["client_credentials"\]/);
		const grant = block("auth0_client_grant", "mcp_read");
		expect(grant).toMatch(/scopes\s*=\s*\[auth0_resource_server_scope\.read_mcp\.scope\]/);
		expect(grant).toMatch(/subject_type\s*=\s*"client"/);
		expect(grant).not.toMatch(/allow_all_scopes/);
	});

	it("use:mcp (a person's permission, Api#416) has its own scope and role, and the M2M grant still names only read:mcp", () => {
		expect(block("auth0_resource_server_scope", "use_mcp")).toMatch(/scope\s*=\s*local\.use_permission/);
		expect(mcpReadTf).toMatch(/use_permission\s*=\s*"use:mcp"/);
		expect(block("auth0_role_permission", "mcp_connector_use_mcp")).toMatch(/permission\s*=\s*auth0_resource_server_scope\.use_mcp\.scope/);
		expect(block("auth0_client_grant", "mcp_read").match(/scopes\s*=\s*\[[^\]]*\]/)![0]).not.toMatch(/use_mcp/);
	});

	it("connector sign-in (Api#416): one fixed public PKCE client, user grant of exactly use:mcp, admin, curate and curate:supervised on the MCP audience, no DCR, callbacks are a documented variable", () => {
		const client = block("auth0_client", "mcp_connector");
		expect(client).toMatch(/app_type\s*=\s*"native"/);
		expect(client).toMatch(/grant_types\s*=\s*\["authorization_code", "refresh_token"\]/);
		expect(block("auth0_client_credentials", "mcp_connector")).toMatch(/authentication_method\s*=\s*"none"/);
		expect(client).toMatch(/allowed_logout_urls\s*=\s*\[\]/);
		expect(client).toMatch(/web_origins\s*=\s*\[\]/);
		expect(client).toMatch(/allowed_origins\s*=\s*\[\]/);
		expect(client).toMatch(/callbacks\s*=\s*concat\(var\.mcp_connector_callbacks, var\.mcp_supervised_agent_callbacks\)/);
		const grant = block("auth0_client_grant", "mcp_connector");
		expect(grant).toMatch(/audience\s*=\s*auth0_resource_server\.mcp\.identifier/);
		expect(grant).toMatch(/subject_type\s*=\s*"user"/);
		expect(grantedScopes(grant)).toEqual(["mcp_use_mcp", "mcp_admin", "mcp_curate", "mcp_curate_supervised"]);
		expect(grant).not.toMatch(/allow_all_scopes/);
		expect(mcpReadTf).not.toMatch(/auth0_tenant|auth0_connection|enable_dynamic_client_registration|oidc_dynamic_client_registration/i);
		expect(mcpReadTf).toMatch(/https:\/\/claude\.ai\/api\/mcp\/auth_callback/);
		expect(mcpReadTf).toMatch(/UNVERIFIED[\s\S]*cursor:\/\/anysphere\.cursor-mcp\/oauth\/callback/);
	});

	it("the role is assigned to nobody and the secret is only a sensitive output (module and both roots)", () => {
		expect(mcpReadTf).not.toMatch(/auth0_user_roles|auth0_user_role\b|auth0_role_permissions/);
		expect(mcpReadTf).not.toMatch(/client_secret_wo|client_secret\s*=\s*"/);
		expect(mcpReadTf).toMatch(/output "client_secret"\s*\{[^}]*sensitive\s*=\s*true/);
		for (const tf of [productionTf, previewTf]) {
			expect(tf).toMatch(/output "mcp_read_client_secret"\s*\{[^}]*module\.mcp_read\.client_secret[^}]*sensitive\s*=\s*true/);
			expect(tf).toMatch(/output "mcp_read_client_id"\s*\{[^}]*module\.mcp_read\.client_id/);
			expect(tf).toMatch(/output "mcp_read_permission"\s*\{[^}]*module\.mcp_read\.permission/);
		}
	});

	it("both roots wire the module and reference the Api by identifier", () => {
		for (const tf of [productionTf, previewTf]) {
			expect(tf).toMatch(/source\s*=\s*"\.\.\/\.\.\/modules\/auth0-mcp-read"/);
		}
	});

	it("the Auth0 workflow triggers on the module for pull_request and push", () => {
		expect(workflow.split('"infra/terraform/modules/auth0-mcp-read/**"').length - 1).toBe(2);
	});
});
