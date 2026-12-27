import { afterEach, describe, expect, it, vi } from "vitest";

import { catalogueIdentityLookup } from "../src/catalogueIdentityLookup";
import { createPerson } from "../src/createPerson";
import { createSubject } from "../src/createSubject";
import {
	postDiscoverySessionClearVotes,
	postDiscoverySessionInclude,
	postDiscoverySessionSyncDocuments,
	postDiscoverySessionVote
} from "../src/discoveryCurationSession";
import { putDiscoverySchedule } from "../src/discoverySchedule";
import {
	postDiscoveryReportRelease,
	postDiscoverySubmissionState,
	putDiscoverySubmissionReview
} from "../src/discoverySubmissions";
import { publishEpisode } from "../src/publish";
import { publishFilm } from "../src/publishCatalogue";
import { pushSubscription } from "../src/pushSubscription";
import { renamePodcast } from "../src/renamePodcast";
import { submitDiscovery } from "../src/submitDiscovery";
import { submitDiscoveryOutcome } from "../src/submitDiscoveryOutcome";
import { postSupportedLanguages } from "../src/supportedLanguages";
import {
	postTitleCasingRulesIgnoredSubject,
	postTitleCasingRulesLowerCaseTerm,
	putTitleCasingRulesKnownTerm
} from "../src/titleCasingRules";
import { transferPodcastKind } from "../src/transferPodcastKind";
import { updatePodcastEpisode } from "../src/updateEpisode";
import { updateNewsReport } from "../src/updateNewsReport";
import { updatePerson } from "../src/updatePerson";
import { updateSubject } from "../src/updateSubject";
import { updateTvShowEpisode } from "../src/updateTvShowEpisode";
import { putXPostOrder } from "../src/xPostOrder";
import { handlerApp, jwtPayload, testEnv } from "./support/honoRoute";

/** A caller's permission is judged before their request body. */

const handlers = [
	["catalogueIdentityLookup", catalogueIdentityLookup, "curate"],
	["createPerson", createPerson, "curate"],
	["createSubject", createSubject, "curate"],
	["postDiscoverySessionVote", postDiscoverySessionVote, "curate"],
	["postDiscoverySessionSyncDocuments", postDiscoverySessionSyncDocuments, "curate"],
	["postDiscoverySessionInclude", postDiscoverySessionInclude, "curate"],
	["postDiscoverySessionClearVotes", postDiscoverySessionClearVotes, "curate"],
	["putDiscoverySchedule", putDiscoverySchedule, "admin"],
	["putDiscoverySubmissionReview", putDiscoverySubmissionReview, "supervise"],
	["postDiscoverySubmissionState", postDiscoverySubmissionState, "admin"],
	["postDiscoveryReportRelease", postDiscoveryReportRelease, "admin"],
	["publishEpisode", publishEpisode, "curate"],
	["publishFilm", publishFilm, "curate"],
	["pushSubscription", pushSubscription, "admin"],
	["renamePodcast", renamePodcast, "admin"],
	["submitDiscovery", submitDiscovery, "curate"],
	["submitDiscoveryOutcome", submitDiscoveryOutcome, "curate"],
	["postSupportedLanguages", postSupportedLanguages, "admin"],
	["postTitleCasingRulesLowerCaseTerm", postTitleCasingRulesLowerCaseTerm, "admin"],
	["putTitleCasingRulesKnownTerm", putTitleCasingRulesKnownTerm, "admin"],
	["postTitleCasingRulesIgnoredSubject", postTitleCasingRulesIgnoredSubject, "admin"],
	["transferPodcastKind", transferPodcastKind, "curate"],
	["updatePodcastEpisode", updatePodcastEpisode, "curate"],
	["updateNewsReport", updateNewsReport, "curate"],
	["updatePerson", updatePerson, "curate"],
	["updateSubject", updateSubject, "curate"],
	["updateTvShowEpisode", updateTvShowEpisode, "curate"],
	["putXPostOrder", putXPostOrder, "admin"]
] as const;

afterEach(() => vi.unstubAllGlobals());

describe("permission before body", () => {
	it.each(handlers)("%s judges the permission before a body that is not JSON, without calling Azure", async (_name, handler, permission) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		for (const [held, status] of [["submit", 403], [permission, 400]] as const) {
			const app = handlerApp("post", "/x", handler, jwtPayload({ permissions: [held] }));
			for (const body of ["{not json", ""]) {
				const resp = await app.request(
					"/x",
					{ method: "POST", headers: { Authorization: "Bearer t", "content-type": "application/json" }, body },
					testEnv()
				);
				expect(resp.status).toBe(status);
			}
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
