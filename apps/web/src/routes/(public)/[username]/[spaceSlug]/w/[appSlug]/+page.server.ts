import { error, redirect } from "@sveltejs/kit";
import { publicSlugRedirectLocation } from "#lib/public-slug-redirect.ts";
import { loadPublicAppDetail } from "#lib/server/public-api.ts";
import {
	SLUG_REDIRECT_CACHE_CONTROL,
	setPublicAppPageCache,
} from "#lib/server/public-cache.ts";
import type { PageServerLoad } from "./$types";

/** Read `?cohub_v=` as a version number; ignore anything malformed. */
function readRequestedVersion(searchParams: URLSearchParams): number | null {
	const raw = searchParams.get("cohub_v");
	if (!raw || !/^\d{1,9}$/.test(raw)) return null;
	const version = Number(raw);
	return version >= 1 ? version : null;
}

export const load: PageServerLoad = async ({
	params,
	fetch,
	url,
	setHeaders,
}) => {
	// Public identifiers are lowercase; mixed-case links land on the canonical address.
	const canonicalPathname = url.pathname.toLowerCase();
	if (canonicalPathname !== url.pathname) {
		setHeaders({ "cache-control": SLUG_REDIRECT_CACHE_CONTROL });
		redirect(308, `${canonicalPathname}${url.search}`);
	}
	const path = {
		username: params.username,
		spaceSlug: params.spaceSlug,
		appSlug: params.appSlug,
		pathname: url.pathname,
	};
	const requestedVersion = readRequestedVersion(url.searchParams);
	const result = await loadPublicAppDetail(path, fetch, {
		version: requestedVersion,
	});

	if (result.ok) {
		const location = publicSlugRedirectLocation(result.detail.redirectTo, url);
		if (location) {
			setHeaders({ "cache-control": SLUG_REDIRECT_CACHE_CONTROL });
			redirect(308, location);
		}
		// This loader fetches the API anonymously, so the rendered document can only
		// ever reflect anonymous-visible data — app visibility alone governs caching.
		setPublicAppPageCache(setHeaders, {
			private: (result.detail.app.visibility ?? "public") === "space",
		});
		const app = result.detail.app;
		return {
			mode: "ready" as const,
			app,
			space: result.detail.space,
			owner: result.detail.owner,
			publisher: result.detail.publisher,
			content: result.detail.content,
			publicUrl: result.detail.publicUrl,
			totalViews: result.detail.totalViews ?? null,
			likeCount: result.detail.likeCount ?? null,
			version: result.detail.version ?? null,
			requestedVersion,
			pathname: url.pathname,
			origin: url.origin,
		};
	}

	// Only a definitive miss should 404 the document.
	// Auth failures, API outages, and shape issues fall back to client load so
	// already-published Works keep working (same as pre-SSR behavior).
	if (result.status === 404) {
		error(404, "App not found");
	}

	setPublicAppPageCache(setHeaders, { private: true });
	return {
		mode: "client" as const,
		pathname: url.pathname,
		origin: url.origin,
		username: params.username,
		spaceSlug: params.spaceSlug,
		appSlug: params.appSlug,
		requestedVersion,
	};
};
