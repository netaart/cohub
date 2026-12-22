import { libraryHref } from "#lib/library-routes.ts";

export const MACHINES_HREF = libraryHref("machines");

export const machineHref = (id: string) =>
	`${MACHINES_HREF}?machine=${encodeURIComponent(id)}`;

export const PAIR_MACHINE_HREF = `${MACHINES_HREF}?pair=1`;
