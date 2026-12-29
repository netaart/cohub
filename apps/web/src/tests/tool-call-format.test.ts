import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentBlock } from "@cohub/protocol/core";
import {
	buildToolCallViewModels,
	summarizeToolCalls,
} from "../lib/components/tool-call-format.ts";

test("a shell command stays executing when its first render includes partial output", () => {
	const content: ContentBlock[] = [
		{
			type: "tool_use",
			id: "cmd",
			name: "bash",
			input: { command: "python3 -u demo.py" },
			_meta: { toolStatus: "running" },
		},
		{
			type: "tool_result",
			tool_use_id: "cmd",
			content: "0\n",
			_meta: { partial: true, toolStatus: "running" },
		},
	];
	const view = () => buildToolCallViewModels({ content, harness: "cohub" })[0];
	const running = view();
	assert.equal(running.phase, "executing");
	assert.equal(running.partialResult, "0\n");
	assert.equal(running.resultPartial, true);
	assert.equal(summarizeToolCalls(content, "cohub").running, true);
	content[1] = {
		type: "tool_result",
		tool_use_id: "cmd",
		content: "0\n1\n",
		_meta: { partial: false, toolStatus: "done" },
	};
	const done = view();
	assert.equal(done.status, "done");
	assert.equal(done.resultPartial, false);
	assert.equal(done.result, "0\n1\n");
});
