import { HttpError } from "@neta-art/cohub";
import { error, redirect } from "@sveltejs/kit";
import { sdk } from "#lib/sdk.ts";
import type { PageLoad } from "./$types";

/**
 * Shell for friendly Space paths. The browser reroutes resolvable addresses to
 * `/spaces/:id/...`, so this load only runs when that resolution failed.
 */
export const load: PageLoad = async ({ params, url }) => {
	const [username = "", spaceSlug = "", ...rest] = params.address.split("/");
	const space = await sdk.spaces.getBySlug(username, spaceSlug).catch((err) => {
		if (err instanceof HttpError) error(err.status, err.message);
		throw err;
	});
	const tail = rest.length ? `/${rest.join("/")}` : "";
	redirect(307, `/spaces/${space.id}${tail}${url.search}${url.hash}`);
};
