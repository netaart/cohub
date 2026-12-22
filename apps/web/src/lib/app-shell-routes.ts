// Vite imports this file with plain Node while loading its config, before workspace packages are built.
import { RESERVED_PLATFORM_PATH_SEGMENTS } from "../../../../packages/protocol/src/public-identifiers.ts";

const reserved = RESERVED_PLATFORM_PATH_SEGMENTS.join("|");

export const APP_SHELL_ROUTES: readonly RegExp[] = [
	/^\/(?:sessions|settings)(?:[/?]|$)/,
	/^\/(?:apps|scheduled|inbox|connections|machines)\/?(?:\?|$)/,
	// Public: `/spaces/:id/{fund,join}`, `/:user/:slug/{w,join}`, reserved paths.
	/^\/spaces(?:\/(?![^/?]+\/(?:fund|join)(?:[/?]|$))|\?|$)/,
	new RegExp(
		`^/(?!(?:${reserved})/)[^/?]+/[^/?]+(?:/(?!(?:w|join)(?:[/?]|$))|/?(?:\\?|$))`,
		"i",
	),
];

export const isAppShellPath = (pathAndSearch: string) =>
	APP_SHELL_ROUTES.some((route) => route.test(pathAndSearch));
