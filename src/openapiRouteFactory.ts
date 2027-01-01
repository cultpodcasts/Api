import { OpenAPIRoute, OpenAPIRouteSchema, contentJson } from "chanfana";
import { z } from "zod";
import { Auth0Middleware } from "./Auth0Middleware";
import { annotateOpenApiAuth, type OpenApiAuthAnnotation } from "./openapiAuth";
import { authenticateEntraWriter } from "./entraWriterAuth";
import {
	ENTRA_HERO_CURATION_WRITE_ROLE,
	ENTRA_SEARCH_INDEX_WRITE_ROLE,
	type EntraWriterRole
} from "./entraWriterRoles";
import { ambiguousIdsSchema, errorSchema } from "./openapiSchemas";
import { SEARCH_INDEX_WRITE_PERMISSION } from "./searchIndexWritePermission";

type RouteHandler = (c: any) => Promise<Response>;

/** Which JWT claim grants the permission. Default is `permissions` or `scope`. */
export type OpenApiAuth = {
	/** Caller must have one of these permissions. Omit when any valid token is enough. */
	anyOf?: readonly string[];
	/**
	 * Claims that are checked. `permissions` alone matches the R2 list handlers,
	 * which do not accept `scope`.
	 */
	claims?: readonly ("permissions" | "scope")[];
	/** Status when the token is missing or invalid. Bookmarks return 403. */
	unauthenticatedStatus?: 401 | 403;
	/**
	 * Token is optional. The operation stays callable without Authorization.
	 * Used by POST /submit, where a URL-only body is stored without a token.
	 */
	optional?: boolean;
	/**
	 * Machine writer routes only: also accept a Microsoft Entra app token from the Functions' managed
	 * identity that carries this app role (cultpodcasts/RedditPodcastPoster#1918, entraWriterAuth.ts).
	 */
	entraRole?: EntraWriterRole;
	/**
	 * With `entraRole`: also accept a person's Azure CLI token carrying that role
	 * (cultpodcasts/RedditPodcastPoster#2023).
	 */
	entraConsole?: boolean;
};

export type { OpenApiAuthAnnotation };

export const curateAuth: OpenApiAuth = { anyOf: ["curate"] };
export const adminAuth: OpenApiAuth = { anyOf: ["admin"] };
export const submitOrCurateAuth: OpenApiAuth = { anyOf: ["submit", "curate"] };
export const curateOrAdminAuth: OpenApiAuth = { anyOf: ["curate", "admin"] };
/** R2 list handlers check `permissions` only, not `scope`. */
export const curatePermissionsClaimAuth: OpenApiAuth = {
	anyOf: ["curate"],
	claims: ["permissions"]
};
/** Discovery badge counts: either badge's permission; each count is judged in getDiscoveryBadges.ts. */
export const discoveryBadgeAuth: OpenApiAuth = { anyOf: ["curate", "supervise", "admin"] };
/** Supervised discovery: list/read submissions (RPP DiscoverySubmissionsController ViewRoles). */
export const discoverySubmissionViewAuth: OpenApiAuth = { anyOf: ["supervise", "admin", "curate:supervised"] };
/** Supervised discovery: save review / apply (RPP SuperviseRoles). */
export const discoverySuperviseAuth: OpenApiAuth = { anyOf: ["supervise", "admin"] };
/** Staged submissions (cultpodcasts/Api#351): list, GET by id (RPP ReadScopes, incl. `supervise` since #1867; `admin` alone is not a read scope) and discard routes use their own sets. A submitter reaches only their own items (decided by Azure by subject). */
export const stagedSubmissionReadAuth: OpenApiAuth = { anyOf: ["curate", "curate:supervised", "submit", "supervise"] };
/** Staged submissions: discard (RPP DiscardScopes): `supervise` does not discard. */
export const stagedSubmissionDiscardAuth: OpenApiAuth = { anyOf: ["curate", "curate:supervised", "submit"] };
/** Staged submissions: commit. A `curate:supervised`-only caller's commit becomes AwaitingSupervisorReview (Azure). */
export const stagedSubmissionCommitAuth: OpenApiAuth = { anyOf: ["curate", "curate:supervised"] };
/** Staged submissions: approve and return (RPP SupervisorScopes). Azure also refuses a `curate:supervised` holder. */
export const stagedSubmissionSuperviseAuth: OpenApiAuth = { anyOf: ["supervise", "admin"] };
/** Admin-only stuck-report release (RPP DiscoveryReportReleasePost). Same as adminAuth; named for intent. */
export const discoveryReportReleaseAuth: OpenApiAuth = adminAuth;
/** `POST /search/admin/docs`: the search-index writer's own permission, nothing else. */
export const searchIndexWriteAuth: OpenApiAuth = {
	anyOf: [SEARCH_INDEX_WRITE_PERMISSION],
	entraRole: ENTRA_SEARCH_INDEX_WRITE_ROLE
};
/** `GET` and `POST /hero-curation/episodes`, the hero routes the Functions call: `curate`, or their Entra role. */
export const heroEpisodesWriterAuth: OpenApiAuth = { anyOf: ["curate"], entraRole: ENTRA_HERO_CURATION_WRITE_ROLE };
/** `POST /hero-curation/episodes` only: the above, or a developer's console token with the same role (RPP #2023). */
export const heroEpisodesAppendAuth: OpenApiAuth = { ...heroEpisodesWriterAuth, entraConsole: true };
/** Read-only MCP tools' lookups (cultpodcasts/Api#359, #416): an M2M client with read:mcp or a person with use:mcp (mcpReadAccess.ts). */
export const mcpReadAuth: OpenApiAuth = { anyOf: ["read:mcp", "use:mcp"] };
export const signedInAuth: OpenApiAuth = {};
export const bookmarkAuth: OpenApiAuth = { unauthenticatedStatus: 403 };
export const optionalSubmitAuth: OpenApiAuth = { optional: true };

type RouteFactoryOptions = {
	auth?: OpenApiAuth | boolean;
	schema?: OpenAPIRouteSchema;
};

const bearerSecurity = [{ bearerAuth: [] }];

function permissionList(anyOf: readonly string[]): string {
	return anyOf.map((permission) => `\`${permission}\``).join(" or ");
}

function applyOpenApiAuth(schema: OpenAPIRouteSchema, auth: OpenApiAuth | boolean | undefined) {
	if (auth == null || auth === false) {
		schema.security = [];
		return;
	}
	const requirement: OpenApiAuth = auth === true ? {} : auth;
	if (requirement.optional) {
		schema.security = [{}, ...bearerSecurity];
		const note =
			"Authentication is optional. A missing token may submit a URL-only body. " +
			"A body that includes podcastId or podcastName, or parentKind, parentId or parentName, requires `submit` or `curate` " +
			"on the JWT `permissions` array or the `scope` claim. A missing token on that body is 401. " +
			"A token without either permission is 403. ID-token roles are not checked.";
		if (!schema.description?.includes("Authentication is optional")) {
			schema.description = schema.description ? `${note} ${schema.description}` : note;
		}
		const responses: NonNullable<OpenAPIRouteSchema["responses"]> = { ...(schema.responses ?? {}) };
		responses[401] = {
			description:
				"Unauthorized — missing or invalid access token when the body names an attach target (podcastId/podcastName or parentKind/parentId/parentName)",
			...contentJson(errorSchema)
		};
		responses[403] = {
			description: "Forbidden — authenticated without `submit` or `curate` on an attach-target body",
			...contentJson(errorSchema)
		};
		schema.responses = responses;
		return;
	}

	schema.security = [{ bearerAuth: [] }];
	const anyOf = requirement.anyOf ?? [];
	const unauthenticated = requirement.unauthenticatedStatus ?? 401;
	const claims = requirement.claims ?? ["permissions", "scope"];
	const claimText =
		claims.length === 1 && claims[0] === "permissions"
			? "Only the JWT `permissions` array is checked. A `scope` value alone is not accepted."
			: "The permission is read from the JWT `permissions` array or the space-delimited `scope` claim. ID-token roles are not checked.";
	const entraNote = requirement.entraRole
		? ` A Microsoft Entra ID app token from the Azure Functions' managed identity with app role \`${requirement.entraRole}\` is accepted instead when the Worker's Entra settings are configured (an invalid one is 401, one without the role is 403).${requirement.entraConsole ? " So is a developer's Azure CLI token with scope `access_as_user` and that role, when `entraConsoleClientId` is also set." : ""}`
		: "";
	const note =
		anyOf.length === 0
			? `Requires an Auth0 access token. Any valid token is enough. A missing or invalid token is ${unauthenticated}.`
			: `Requires an Auth0 access token with ${permissionList(anyOf)}. ${claimText} A missing or invalid token is ${unauthenticated}. A token without that permission is 403.`;
	if (!schema.description?.includes("Requires an Auth0 access token")) {
		const full = `${note}${entraNote}`;
		schema.description = schema.description ? `${full} ${schema.description}` : full;
	}

	const responses: NonNullable<OpenAPIRouteSchema["responses"]> = { ...(schema.responses ?? {}) };
	if (unauthenticated === 401) {
		responses[401] = {
			description: "Unauthorized — missing or invalid access token",
			...contentJson(errorSchema)
		};
	} else {
		delete responses[401];
	}
	if (anyOf.length > 0) {
		responses[403] = {
			description: `Forbidden — authenticated without ${permissionList(anyOf)}`,
			...contentJson(errorSchema)
		};
	} else if (unauthenticated === 403) {
		responses[403] = {
			description: "Unauthorized — missing or invalid access token",
			...contentJson(errorSchema)
		};
	} else {
		delete responses[403];
	}
	schema.responses = responses;
}

export function registerBearerAuthScheme(registry: {
	registerComponent: (type: "securitySchemes", name: string, component: object) => unknown;
}) {
	registry.registerComponent("securitySchemes", "bearerAuth", {
		type: "http",
		scheme: "bearer",
		bearerFormat: "JWT",
		description:
			"Auth0 access token. Each protected operation names the permission it requires. " +
			"Unless that operation says otherwise, the permission may appear in `permissions` or in `scope`. " +
			"ID-token roles are not checked. " +
			"The machine writer operations that say so also accept a Microsoft Entra ID app token."
	});
}

/** Shallow copy so auth metadata is not written onto the caller's schema object. */
function copyOpenApiSchema(schema: OpenAPIRouteSchema): OpenAPIRouteSchema {
	return {
		...schema,
		responses: schema.responses == null ? schema.responses : { ...schema.responses }
	};
}

export function createOpenApiRoute(handler: RouteHandler, options: RouteFactoryOptions = {}) {
	const schema = copyOpenApiSchema(options.schema ?? {});
	applyOpenApiAuth(schema, options.auth);
	const requiresAuth = Boolean(options.auth);
	const openApiAuth = options.auth;
	const authAnnotation = annotateOpenApiAuth(options.auth);

	return class extends OpenAPIRoute {
		static readonly openApiSchema: OpenAPIRouteSchema = schema;
		static readonly requiresAuth = requiresAuth;
		/** Raw `createOpenApiRoute` auth option (false/undefined = public). */
		static readonly openApiAuth: OpenApiAuth | boolean | undefined = openApiAuth;
		/** Compact public / signed-in / authorised classification for contract tests. */
		static readonly authAnnotation: OpenApiAuthAnnotation = authAnnotation;
		schema: OpenAPIRouteSchema = schema;

		async handle(c: any): Promise<Response> {
			if (typeof options.auth === "object" && options.auth.entraRole) {
				const entra = await authenticateEntraWriter(c, options.auth.entraRole, {
					allowConsole: options.auth.entraConsole
				});
				if (entra instanceof Response) return entra;
				if (entra === "accepted") return handler(c);
			}
			if (options.auth) {
				const middlewareResult = await Auth0Middleware(c, async () => {});
				if (middlewareResult instanceof Response) {
					return middlewareResult;
				}
			}
			return handler(c);
		}
	};
}

/**
 * Auth response matrix (Wave 2 Vitest: auth-matrix.spec.ts):
 * - 401 Unauthorized: missing or invalid bearer / Auth0 payload
 * - 403 Forbidden: authenticated but missing required permission (e.g. curate, admin)
 *
 * Proxied Azure routes also surface upstream 4xx via forwardStatuses / passthrough.
 */
export const authResponses = {
	401: {
		description: "Unauthorized — missing or invalid authentication",
		...contentJson(errorSchema)
	},
	403: {
		description: "Forbidden — authenticated but missing required permission",
		...contentJson(errorSchema)
	}
};

export const notFoundResponse = {
	404: {
		description: "Not found",
		...contentJson(errorSchema)
	}
};

export const serverErrorResponse = {
	500: {
		description: "Upstream or worker failure",
		...contentJson(errorSchema)
	}
};

export const ambiguousPodcastNameConflict = {
	description: "Ambiguous podcast name",
	...contentJson(ambiguousIdsSchema)
};

export const ambiguousCatalogueNameConflict = {
	description: "Ambiguous TV show or film name",
	...contentJson(ambiguousIdsSchema)
};

export const ambiguousNewsOrganisationNameConflict = {
	description: "Ambiguous news organisation name (JSON array of matching ids)",
	...contentJson(ambiguousIdsSchema)
};

export const idParam = z.object({ id: z.string() });
export const nameParam = z.object({ name: z.string() });
export const identifierParam = z.object({
	identifier: z
		.string()
		.describe(
			"Guid or route-form name. Names may contain `/` and must be percent-encoded as `%2F`; the Worker matches with `:identifier{.+}`."
		)
});
export const episodeIdParam = z.object({ episodeId: z.string().uuid() });
export const podcastAndEpisodeParam = z.object({ podcastName: z.string(), episodeId: z.string() });
/** `GET /pagedetails/:podcastName/:episodeId`: an episode, or a news organisation / TV show hub (Api #175). */
export const pageDetailsParam = z.object({
	podcastName: z
		.string()
		.describe("Podcast / series name for an episode, or `news` / `tv` for a hub page."),
	episodeId: z
		.string()
		.describe(
			"Episode UUID or catalogue short id. After `news` / `tv`, a value that is not an id is the outlet / show name (hub page): after `news` it is always a news organisation (a news show is only reachable nested under its outlet, `/pagedetails/news/{outlet}/{show}`)."
		)
});
/** `GET /pagedetails/news/:outlet/:second`: a NewsShow hub, or a desk item of the outlet (RPP #1652). */
export const newsNestedPageDetailsParam = z.object({
	outlet: z.string().describe("News organisation display name (exact, as the organisation hub `/pagedetails/news/{name}`)."),
	second: z
		.string()
		.describe(
			"Episode UUID or catalogue short id: a desk item of the outlet. Anything else is the news show name or slug, or the exact news podcast name, within the outlet (the hub)."
		)
});
/** `GET /pagedetails/news/:outlet/:show/:id`: a report under a NewsShow (RPP #1652). */
export const newsShowItemPageDetailsParam = z.object({
	outlet: z.string().describe("News organisation display name."),
	show: z.string().describe("News show name or slug, or exact news podcast name, within the outlet."),
	id: z.string().describe("Episode UUID or catalogue short id of a report of the show, or of an episode of the podcast.")
});
export const podcastIdAndEpisodeParam = z.object({ podcastId: z.string(), episodeId: z.string() });
export const podcastNameAndIdParam = z.object({ name: z.string(), id: z.string() });
