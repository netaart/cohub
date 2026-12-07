import assert from "node:assert/strict";
import { test } from "node:test";
import { avatarInitials } from "#lib/avatar-initials.ts";

test("avatarInitials pairs Latin letters, keeps one wide glyph or emoji, and falls back", () => {
	for (const [name, initials] of [
		["Pixel Editor", "PE"],
		["cohub", "CO"],
		["todo-board", "TB"],
		["[beta] tool", "BT"],
		["3D studio", "3S"],
		["x", "X"],
		["我的待办看板", "我"],
		["天気予報", "天"],
		["한국어 앱", "한"],
		["我的 App", "我"],
		["AI 助手", "AI"],
		["A 助手", "A"],
		["A助手", "A"],
		["🎨 调色板", "🎨"],
		["👩‍💻 Dev", "👩‍💻"],
		["", "SP"],
		["  --  ", "SP"],
		[null, "SP"],
	] as const) {
		assert.equal(avatarInitials(name, "SP"), initials, String(name));
	}
});
