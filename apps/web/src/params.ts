import { defineParams } from "@sveltejs/kit/params";
// Kit imports this file with plain Node at build time, before workspace packages are built.
import { isReservedPublicIdentifier } from "../../../packages/protocol/src/public-identifiers.ts";

export const params = defineParams({
	library: (param) =>
		param === "apps" ||
		param === "scheduled" ||
		param === "inbox" ||
		param === "connections" ||
		param === "machines"
			? param
			: undefined,
	// `:username/:spaceSlug/...`; platform path segments are never Space addresses.
	spaceAddress: (param) => {
		const [username, spaceSlug] = param.split("/");
		if (!username || !spaceSlug) return undefined;
		return isReservedPublicIdentifier("username", username.toLowerCase())
			? undefined
			: param;
	},
});
