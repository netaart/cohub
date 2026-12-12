import { redirect } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = ({ params, url }) =>
	redirect(308, `/gifts/${encodeURIComponent(params.id)}${url.search}`);
