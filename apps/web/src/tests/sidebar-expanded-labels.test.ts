import assert from "node:assert/strict";
import { test } from "node:test";
import type { LabelListItem } from "@neta-art/cohub";
import {
	ALL_CHATS_LABEL_ID,
	resolveExpandedLabelIds,
} from "../lib/stores/sidebar-source-labels.ts";

test("opens Human by default and falls back to All", () => {
	const human = {
		id: "human",
		source: "system",
		systemKey: "session-initiator:human",
	};
	const labels = [
		{
			id: "initiator",
			source: "system",
			parentId: null,
			systemKey: "session-initiator:root",
			children: [human],
		},
	] as unknown as LabelListItem[];
	assert.deepEqual([...resolveExpandedLabelIds(undefined, labels)], ["human"]);
	assert.deepEqual(
		[...resolveExpandedLabelIds(undefined, [])],
		[ALL_CHATS_LABEL_ID],
	);
});
