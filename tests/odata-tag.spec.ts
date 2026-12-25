import { describe, expect, it } from "vitest";
import { odata } from "../src/odataTag";

/** cultpodcasts/Api#469: our `odata` tagged template, with the behaviour of the `@azure/search-documents` one. */

describe("odata tagged template", () => {
	it("quotes a string value and doubles its quotes", () => {
		expect(odata`name eq ${"O'Hara"}`).toBe("name eq 'O''Hara'");
		expect(odata`name eq ${"''"}`).toBe("name eq ''''''");
		expect(odata`name eq ${""}`).toBe("name eq ''");
		expect(odata`name eq ${"') or (id ne '"}`).toBe("name eq ''') or (id ne '''");
		expect(odata`name eq ${"Show (UK) & 100% / \\ $1"}`).toBe("name eq 'Show (UK) & 100% / \\ $1'");
	});

	it("does not add quotes when the text before the value already ends with one, but still doubles quotes", () => {
		expect(odata`name eq '${"O'Hara"}'`).toBe("name eq 'O''Hara'");
		expect(odata`name eq ' ${"a"}'`).toBe("name eq ' a'");
	});

	it("writes null and undefined as the OData null, unquoted", () => {
		expect(odata`id eq ${null}`).toBe("id eq null");
		expect(odata`id eq ${undefined}`).toBe("id eq null");
		expect(odata`id eq '${null}'`).toBe("id eq 'null'");
		expect(odata`id eq ${"null"}`).toBe("id eq 'null'");
	});

	it("writes a value that is not a string as it is", () => {
		expect(odata`a eq ${0} and b eq ${-1.5} and c eq ${true} and d eq ${false}`).toBe("a eq 0 and b eq -1.5 and c eq true and d eq false");
	});

	it("keeps the text around several values, and a template with none", () => {
		expect(odata`(a eq ${"x"}) or (b eq ${"y"})`).toBe("(a eq 'x') or (b eq 'y')");
		expect(odata`${"x"}`).toBe("'x'");
		expect(odata`a eq 1`).toBe("a eq 1");
	});
});
