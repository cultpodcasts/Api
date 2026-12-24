import { describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import { newsReportDtoSchema } from "../src/openapiSchemas";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";

describe("published news report and discovery conflict responses", () => {
	const id = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

	it("keeps the news show fields of a news report", () => {
		const show = newsReportDtoSchema.pick({ newsShowId: true, newsShowName: true });
		expect(show.parse({ newsShowId: id, newsShowName: "Show" })).toEqual({ newsShowId: id, newsShowName: "Show" });
		expect(show.parse({})).toEqual({});
	});

	it("documents both 409 bodies of POST /discovery-curation", () => {
		const registered = registerOpenApiRoutes({ get: () => {}, post: () => {}, put: () => {}, patch: () => {}, delete: () => {} });
		const route = registered.find((r) => r.method === "post" && r.path === "/discovery-curation")!;
		const body = (route.route as any).openApiSchema.responses[409].content["application/json"].schema;
		const kindTarget = {
			message: "Success",
			errorsOccurred: true,
			results: [{ discoveryItemId: id, message: "Error", error: "KindTargetConflict" }],
			conflict: "KindTargetConflict"
		};

		expect(body.parse(kindTarget)).toEqual(kindTarget);
		expect(body.parse({ message: "busy", documentIds: [id] })).toEqual({ message: "busy", documentIds: [id] });
	});
});
