import type { MachinePort } from "@neta-art/cohub";
import { AccountResource } from "#lib/features/settings/account-resource.svelte.ts";
import { sdk } from "#lib/sdk.ts";

const resources = new Map<string, AccountResource<MachinePort[]>>();

/** A machine's public ports: the last known list at once, then the machine's own. */
export function machinePorts(machine: { id: string; name: string }) {
	const { id, name } = machine;
	const key = `${id}/${name}`;
	let resource = resources.get(key);
	if (!resource) {
		resource = new AccountResource(`machine-ports-v1:${id}`, () =>
			sdk.machines.ports(name).then(({ ports }) => ports),
		);
		resources.set(key, resource);
	}
	return resource;
}
