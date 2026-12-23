import { describe, expect, it } from "vitest";
import { tvShowChangeRequestSchema, tvShowDtoSchema } from "../src/openapiSchemas";

// RPP #1895: curators edit a TV show's watch links. Public display waits for D1 search (RPP #2013).

describe("TV show services OpenAPI", () => {
	it("keeps services on the PATCH body and the curator GET", () => {
		const services = { netflix: { url: "https://www.netflix.com/title/81000001" } };
		expect(tvShowChangeRequestSchema.parse({ services }).services).toEqual(services);
		const dto = tvShowDtoSchema.parse({ id: "00112233-4455-4677-8899-aabbccddeeff", name: "Invented", services });
		expect(dto.services?.netflix).toBeDefined();
	});
});
