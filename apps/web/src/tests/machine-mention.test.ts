import assert from "node:assert/strict";
import { test } from "node:test";
import type { Machine, Machines, SharedMachine } from "@neta-art/cohub";
import {
	buildMachineMentionSnippet,
	matchMachineMentions,
} from "#lib/mentions/machine.ts";
import { tokenizeResourceMentionText } from "#lib/mentions/resource.ts";

const machine = (name: string, online: boolean) =>
	({ id: name, name, hostname: `${name}.local`, online }) as Machine;
const machines: Machines = {
	machines: [machine("attic", false), machine("studio", true)],
	shared: [machine("wen/render-box", true) as unknown as SharedMachine],
};

test("a picked machine is mentioned by its owner's address and reads back as one", () => {
	const items = matchMachineMentions(machines, "", "lin");
	assert.deepEqual(
		items.map((item) => item.address),
		["lin/studio", "wen/render-box", "lin/attic"],
	);
	const text = items.map(buildMachineMentionSnippet).join("");
	assert.deepEqual(
		tokenizeResourceMentionText(text).flatMap((token) =>
			token.type === "machineMention" ? [[token.label, token.address]] : [],
		),
		[
			["studio", "lin/studio"],
			["wen/render-box", "wen/render-box"],
			["attic", "lin/attic"],
		],
	);
	assert.deepEqual(
		matchMachineMentions(machines, "render", "lin").map((item) => item.name),
		["wen/render-box"],
	);
});

test("a malformed machine address stays text", () => {
	for (const address of ["a/b/c", "lin/Studio", "lin/", "studio?x=1"])
		assert.equal(
			tokenizeResourceMentionText(`@[x](cohub://machines/${address})`)[0]?.type,
			"text",
		);
});
