import { robotsTxt } from "#lib/server/robots.ts";
import { PUBLIC_COHUB_ENV } from "$app/env/public";

export const prerender = true;

export const GET = () =>
	new Response(robotsTxt(PUBLIC_COHUB_ENV), {
		headers: { "content-type": "text/plain; charset=utf-8" },
	});
