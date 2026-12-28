import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { findForbiddenChanges } from "../infra/terraform/scripts/plan-guard.mjs";
// @ts-expect-error plain ESM script without type declarations
import { readCloudBlock } from "../infra/terraform/scripts/hcp-workspace-check.mjs";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const stack = "infra/terraform-api/production";
const workflow = read(".github/workflows/api-stack.yml");
const job = (name: string) => workflow.split(new RegExp(`\\n  ${name}:\\n`))[1].split(/\n  (?:#|[a-z_]+:\n)/)[0];

describe("API Terraform stack: the MCP audit database (#559)", () => {
	const main = read(`${stack}/main.tf`);

	it("is one deletion-protected D1 database in its own workspace, with its id as an output", () => {
		expect(main.match(/resource "/g)).toHaveLength(1);
		expect(main).toMatch(/resource "cloudflare_d1_database" "mcp_audit"[\s\S]*name\s*=\s*"cultpodcasts-mcp-audit"/);
		expect(main).toMatch(/prevent_destroy\s*=\s*true/);
		expect(read(`${stack}/outputs.tf`)).toContain("cloudflare_d1_database.mcp_audit.id");
		expect(readCloudBlock(read(`${stack}/versions.tf`))).toEqual({ organization: "cultpodcasts", workspace: "cultpodcasts-api-d1" });
	});

	it("is not created without the manual flag", () => {
		const plan = { format_version: "1.2", resource_changes: [{ address: "cloudflare_d1_database.mcp_audit", type: "cloudflare_d1_database", change: { actions: ["create"] } }] };
		expect(findForbiddenChanges(plan)).toHaveLength(1);
		expect(findForbiddenChanges(plan, { allowD1Create: true })).toEqual([]);
	});

	it("applies only from a manual run on main, behind approval, after the guard", () => {
		expect(workflow).not.toMatch(/^ {2}push:/m);
		expect(workflow.match(/terraform -chdir="\$TF_DIR" apply/g)).toHaveLength(1);
		expect(workflow).not.toMatch(/-destroy|terraform[^\n]* destroy/);
		const apply = job("apply");
		expect(apply).toContain("if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
		expect(apply).toContain("environment: cloudflare-api-production");
		expect(apply).toContain("secrets.TF_API_APPLY_CLOUDFLARE_API_TOKEN");
		expect(apply).toContain("needs: [validate, plan, approval_gate]");
		expect(apply.indexOf("plan-guard.mjs")).toBeGreaterThan(-1);
		expect(apply.indexOf("plan-guard.mjs")).toBeLessThan(apply.indexOf('"$TF_DIR" apply'));
		expect(job("approval_gate")).toContain("required_reviewers");
		expect(job("approval_gate")).toContain("environments/cloudflare-api-production");
		expect(job("approval_gate")).toMatch(/if ! reviewers=\$\(gh api [\s\S]*?2>\/dev\/null\); then\s+reviewers=0\s+fi/);
		expect(job("approval_gate")).not.toContain("|| echo 0");
	});

	it("shares no apply environment or apply token with the search stacks", () => {
		expect(workflow).not.toMatch(/TF_APPLY_CLOUDFLARE_API_TOKEN|TF_PREVIEW_CLOUDFLARE_API_TOKEN|environment:\s*cloudflare-(production|preview)\b/);
		expect(read(".github/workflows/search-stack.yml")).not.toMatch(/TF_API_APPLY|cloudflare-api-production/);
	});

	it("stays outside the search stack, so it never runs or blocks a search deploy", () => {
		const search = read(".github/workflows/search-stack.yml");
		expect(search).not.toContain("terraform-api");
		expect(search).not.toContain("api-stack");
		expect(stack.startsWith("infra/terraform/")).toBe(false);
		expect(read("infra/terraform/search/production/main.tf")).not.toMatch(/mcp/i);
	});
});
