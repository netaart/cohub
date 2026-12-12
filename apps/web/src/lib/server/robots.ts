import { PUBLIC_APP_PAGES_INDEXABLE } from "../seo.ts";

const UNINDEXED_PATH =
	/^\/(?:sessions(?:\/|$)|spaces\/|referrals\/|gifts?\/|trending$)/;
const PUBLIC_APP_PAGE_ROUTE = "/(public)/[username]/[spaceSlug]/w/[appSlug]";

const PRODUCTION_ROBOTS_TXT = `# Site summary for AI agents: https://cohub.live/llms.txt (Chinese: https://cohub.live/zh/llms.txt)
User-agent: *
Disallow: /sessions$
Disallow: /sessions/
Disallow: /spaces/
Disallow: /referrals/
Disallow: /gift/
Disallow: /gifts/
Disallow: /trending$

Sitemap: https://cohub.live/sitemap.xml
Sitemap: https://cohub.live/sitemap-seo.xml
`;

const BLOCK_ALL_ROBOTS_TXT = `User-agent: *
Disallow: /
`;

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

export function robotsTxt(cohubEnv: string): string {
	return cohubEnv === "prod" ? PRODUCTION_ROBOTS_TXT : BLOCK_ALL_ROBOTS_TXT;
}

/** Outside production every response, static assets included, is noindex. */
export function withDeploymentRobotsTag(
	response: Response,
	cohubEnv: string,
): Response {
	if (cohubEnv === "prod" || response.status === 101) return response;
	const tagged = new Response(response.body, response);
	tagged.headers.set("x-robots-tag", "noindex, nofollow");
	return tagged;
}
