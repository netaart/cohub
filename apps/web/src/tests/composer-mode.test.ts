import assert from "node:assert/strict";
import { test } from "node:test";
import {
	matchComposerModeCommand,
	parseComposerModeCommand,
} from "#lib/composer-mode.ts";

const labels = { agent: "Agent", chat: "对话", create: "创建", note: "记录" };

test("colon commands suggest and resolve composer modes", () => {
	assert.deepEqual(matchComposerModeCommand(":c", labels), ["chat", "create"]);
	assert.deepEqual(matchComposerModeCommand(":对", labels), ["chat"]);
	assert.equal(matchComposerModeCommand("10:30", labels), null);
	assert.equal(parseComposerModeCommand(" :CHAT ", labels), "chat");
	assert.equal(parseComposerModeCommand(":c", labels), null);
});
