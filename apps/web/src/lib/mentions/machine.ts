import {
	buildMachineMentionMarkdown,
	MACHINE_MENTION_URI_PREFIX,
	MACHINE_NAME_PATTERN,
	parseUsername,
} from "@cohub/protocol";
import type { Machine, Machines, SharedMachine } from "@neta-art/cohub";

export type MachineMentionSuggestion = {
	type: "machine";
	id: string;
	address: string;
	name: string;
	machine: Machine | SharedMachine;
};

const MAX_MACHINES = 50;

export function matchMachineMentions(
	machines: Machines | null,
	query: string,
	username: string | null,
): MachineMentionSuggestion[] {
	const q = query.trim().toLowerCase();
	const suggest = (
		machine: Machine | SharedMachine,
		address: string,
	): MachineMentionSuggestion => ({
		type: "machine",
		id: `machine:${machine.id}`,
		address,
		name: machine.name,
		machine,
	});
	const rank = ({ name, machine }: MachineMentionSuggestion) => {
		if (!q) return 1;
		const texts = [name, name.split("/").at(-1) ?? name, machine.hostname].map(
			(text) => text.toLowerCase(),
		);
		if (texts.some((text) => text.startsWith(q))) return 0;
		return texts.some((text) => text.includes(q)) ? 1 : -1;
	};
	return [
		...(machines?.machines ?? []).map((machine) =>
			suggest(machine, username ? `${username}/${machine.name}` : machine.name),
		),
		...(machines?.shared ?? []).map((machine) =>
			suggest(machine, machine.name),
		),
	]
		.map((item) => ({ rank: rank(item), item }))
		.filter(({ rank }) => rank >= 0)
		.sort(
			(a, b) =>
				Number(b.item.machine.online) - Number(a.item.machine.online) ||
				a.rank - b.rank ||
				a.item.name.localeCompare(b.item.name),
		)
		.slice(0, MAX_MACHINES)
		.map(({ item }) => item);
}

export const buildMachineMentionSnippet = (item: MachineMentionSuggestion) =>
	`${buildMachineMentionMarkdown({ address: item.address, label: item.name })} `;

export function parseMachineMentionUri(uri: string): string | null {
	if (!uri.startsWith(MACHINE_MENTION_URI_PREFIX)) return null;
	const address = uri.slice(MACHINE_MENTION_URI_PREFIX.length);
	const [name = "", owner, ...rest] = address.split("/").reverse();
	const valid =
		rest.length === 0 &&
		MACHINE_NAME_PATTERN.test(name) &&
		(owner === undefined || parseUsername(owner) === owner);
	return valid ? address : null;
}
