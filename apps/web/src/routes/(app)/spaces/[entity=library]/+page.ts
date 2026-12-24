import { redirect } from "@sveltejs/kit";
import type { PageLoad } from "./$types";

/** Library pages lived under `/spaces`; push notifications, bookmarks and installed apps still open them there. */
export const load: PageLoad = ({ params, url }) => {
	throw redirect(302, `/${params.entity}${url.search}`);
};
