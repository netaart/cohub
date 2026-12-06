import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildSlashCommandIndex,
	rankSlashCommands,
	slashCommandLabel,
} from "#lib/slash-command-rank.ts";

const index = buildSlashCommandIndex({
	prompts: [
		{ name: "review", description: "Review the diff", scope: "platform" },
		{
			name: "fix-regression",
			description: "Find what broke",
			category: "dev",
			scope: "platform",
		},
		{ name: "standup", description: "Daily notes", scope: "project" },
	],
	skills: [
		{
			name: "release",
			description: "Ship a version",
			scope: "mod",
			source: { type: "mod", modSpaceId: "m2", mountSlug: "zeta" },
		},
		{
			name: "code-review",
			description: "Review code changes",
			scope: "mod",
			source: { type: "mod", modSpaceId: "m1", mountSlug: "alpha" },
		},
		{ name: "lint", description: "Run linters", scope: "platform" },
		{ name: "notes", description: "Keep notes", scope: "user" },
	],
	harnessCommands: [
		{ name: "resume", insert: "/resume", source: "builtin" },
		{ name: "review", insert: "/review", source: "builtin" },
	],
	harnessLabel: "Claude Code",
});

const labels = (query: string) =>
	rankSlashCommands(index, query).map((item) => `/${slashCommandLabel(item)}`);

test("browse order keeps each group contiguous, nearest scope first", () => {
	assert.deepEqual(labels(""), [
		"/standup",
		"/fix-regression",
		"/review",
		"/skill:notes",
		"/skill:code-review",
		"/skill:release",
		"/skill:lint",
		"/resume",
	]);
});

test("typing promotes by match quality and otherwise keeps browse order", () => {
	assert.deepEqual(labels("re"), [
		"/review",
		"/skill:release",
		"/resume",
		"/fix-regression",
		"/skill:code-review",
	]);
});
