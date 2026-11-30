import { PUBLIC_APP_PAGES_INDEXABLE } from "../seo.ts";

const UNINDEXED_PATH = /^\/(?:sessions(?:\/|$)|spaces\/|referrals\/|trending$)/;
const PUBLIC_APP_PAGE_ROUTE = "/(public)/[username]/[spaceSlug]/w/[appSlug]";

/** `X-Robots-Tag` value for a rendered route, or null to leave indexing to the page. */
export function robotsTag(
	pathname: string,
	routeId: string | null,
): string | null {
	if (routeId?.startsWith("/(app)/") || UNINDEXED_PATH.test(pathname))
		return "noindex";
	if (routeId === PUBLIC_APP_PAGE_ROUTE && !PUBLIC_APP_PAGES_INDEXABLE)
		return "noindex";
	return null;
}
