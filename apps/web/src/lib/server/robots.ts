/** `X-Robots-Tag` value for a rendered route, or null to leave indexing to the page. */
export function robotsTag(routeId: string | null): string | null {
	return routeId?.startsWith("/(app)/") ? "noindex" : null;
}
