import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentBlock } from "@cohub/protocol/core";
import {
	joinReturnedDraft,
	queuedTurnDraft,
} from "../lib/features/session-chat/queued-turn-draft.ts";

const url = "https://public.cohub.live/p/a/cat.webp";
const imageBlock: ContentBlock = {
	type: "image",
	source: { type: "url", url },
	_meta: {
		filename: "cat.webp",
		mediaType: "image/webp",
		size: 120,
		width: 4,
		height: 3,
	},
};
const viewport = (viewports: unknown[]): ContentBlock => ({
	type: "text",
	text: "Viewport",
	_meta: { attachmentKind: "viewport", viewports },
});

const draftOf = (
	userContent: ContentBlock[],
	meta: Record<string, unknown> | null = null,
) => queuedTurnDraft({ id: "t1", userContent, meta });

test("a queued message returns its text and attachments to the composer", () => {
	const draft = draftOf([
		{
			type: "text",
			text: "line one\nline two\n\nFiles:\n- `/tmp/uploads/u1/a.pdf`\n- `/tmp/uploads/u1/cat.webp`",
		},
		viewport([{ kind: "file", path: "a.ts" }]),
		imageBlock,
		{
			type: "text",
			text: "[File: notes.md]\n# Notes",
			_meta: {
				filename: "notes.md",
				mediaType: "text/markdown",
				attachmentKind: "text",
				size: 7,
			},
		},
	]);
	assert.equal(
		draft?.text,
		"line one\nline two\n\nFiles:\n- `/tmp/uploads/u1/a.pdf`\n- `/tmp/uploads/u1/cat.webp`",
	);
	assert.deepEqual(
		draft?.attachments.map((attachment) =>
			attachment.kind === "image"
				? [attachment.kind, attachment.name, attachment.uploadedUrl]
				: attachment.kind === "text"
					? [attachment.kind, attachment.name, attachment.text]
					: [attachment.kind],
		),
		[
			["image", "cat.webp", url],
			["text", "notes.md", "# Notes"],
		],
	);
});

test("a queued message comes back as typed", () => {
	assert.equal(
		draftOf([{ type: "shell_command", command: "pwd", rawText: "!pwd" }])?.text,
		"!pwd",
	);
	assert.equal(
		draftOf([{ type: "text", text: "Expanded plan template" }], {
			promptTemplate: { name: "plan", rawInput: "/plan ship it" },
		})?.text,
		"/plan ship it",
	);
});

test("a queued message with an unrestorable image or media-viewer content stays queued", () => {
	const text: ContentBlock = { type: "text", text: "look" };
	assert.equal(
		draftOf([
			text,
			{
				type: "image",
				source: { type: "base64", media_type: "image/png", data: "AA==" },
			},
		]),
		null,
	);
	assert.equal(
		draftOf([
			text,
			viewport([{ kind: "media", path: "/workspace/diagram.webp" }]),
		]),
		null,
	);
});

test("returned messages keep their order and the draft goes last unchanged", () => {
	assert.equal(
		joinReturnedDraft(["steer", "follow-up"], "    def f():\n"),
		"steer\n\nfollow-up\n\n    def f():\n",
	);
	assert.equal(
		joinReturnedDraft(["!pwd"], "summarize"),
		"```\n!pwd\n```\n\nsummarize",
	);
});
