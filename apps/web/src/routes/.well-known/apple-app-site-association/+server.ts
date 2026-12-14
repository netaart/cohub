import {
	browserOnlyPatterns,
	NATIVE_APPS,
	nativeDeployment,
} from "@cohub/protocol/native-apps";
import type { RequestHandler } from "@sveltejs/kit";
import { PUBLIC_COHUB_ENV } from "$app/env/public";

const bundleId = nativeDeployment(PUBLIC_COHUB_ENV)?.ios.bundleId;
const apps = bundleId ? [`${NATIVE_APPS.appleTeamId}.${bundleId}`] : [];

// The internal TestFlight build pairs the App Store ID with dev sign-in.
const testFlight = nativeDeployment("prod")?.ios.bundleId;
const credentials =
	PUBLIC_COHUB_ENV === "dev" && testFlight
		? [...apps, `${NATIVE_APPS.appleTeamId}.${testFlight}`]
		: apps;

const association = {
	applinks: {
		details: apps.map((appID) => ({
			appIDs: [appID],
			components: [
				...browserOnlyPatterns().map((path) => ({ "/": path, exclude: true })),
				{ "/": "/*" },
			],
		})),
	},
	webcredentials: { apps: credentials },
};

export const GET: RequestHandler = () =>
	Response.json(association, {
		headers: { "cache-control": "public, max-age=3600" },
	});
