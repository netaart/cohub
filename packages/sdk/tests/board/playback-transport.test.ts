import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardPlaybackCommand, BoardPlaybackSnapshot } from "@cohub/protocol";
import { BoardClient } from "../../src/board/client/index.js";
import { createBoardEditor } from "../../src/board/editor/index.js";
import { createBoardTransport, nextLocalPlayback } from "../../src/board/player/index.js";
import type { HttpTransport } from "../../src/transport.js";
import { boardDocument } from "./fixtures.js";

const document = boardDocument({ animations: { intro: { duration: 1_000 } } });

test("a late play response acknowledges the command without rolling back the replica", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const response = Promise.withResolvers<{ playback: BoardPlaybackSnapshot }>();
	const http = {
		request: (path: string) => path.endsWith("/playback")
			? response.promise
			: Promise.resolve({ ...document, id: "board", title: "Board", version: 1, playback: null }),
	} as unknown as HttpTransport;
	const board = new BoardClient({ boardId: "board", http, websocket: null });
	const { replica, release } = board.replica();
	t.after(release);
	await new Promise<void>((resolve) => {
		const stop = replica.subscribe(({ loaded }) => {
			if (!loaded) return;
			stop();
			resolve();
		});
	});
	const sent = Promise.withResolvers<BoardPlaybackSnapshot | null>();
	const commands: BoardPlaybackCommand[] = [];
	const editor = createBoardEditor({ document, onCommit: () => assert.fail("Playback must not edit the Board") });
	const transport = createBoardTransport({ editor, send(command) {
		commands.push(command);
		void board.control(command).then(sent.resolve, sent.reject);
		return sent.promise;
	} });
	t.after(transport.destroy);
	t.after(replica.subscribe(({ playback }) => transport.setPlayback(playback)));
	transport.seek(100);
	transport.play();
	const command = commands[0];
	assert.ok(command);
	const accepted = nextLocalPlayback(null, command, document);
	assert.ok(accepted);
	t.mock.timers.tick(4_000);
	const seek = nextLocalPlayback(accepted, { type: "seek", commandId: "seek", position: 500 }, document);
	assert.ok(seek);
	replica.receivePlayback(seek);
	response.resolve({ playback: accepted });
	assert.strictEqual(await sent.promise, accepted);
	assert.strictEqual(replica.state.playback, seek);
	assert.equal(editor.playhead, null);
	assert.equal(transport.getSnapshot().time, 500);
});

test("scrubbing a playing animation sends one play on release, keeping its pace", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const editor = createBoardEditor({ document, onCommit: () => assert.fail("Playback must not edit the Board") });
	const commands: BoardPlaybackCommand[] = [];
	const playback = nextLocalPlayback(null, { type: "play", commandId: "start", animationId: "intro", position: 0, timeScale: 0.5, seed: "fixed" }, document);
	const transport = createBoardTransport({ editor, playback, send: (command) => { commands.push(command); } });
	t.after(transport.destroy);
	transport.scrub(300);
	transport.scrub(600);
	assert.deepEqual(commands, []);
	assert.equal(transport.getSnapshot().time, 600);
	transport.release();
	assert.equal(commands.length, 1);
	assert.partialDeepStrictEqual(commands[0], { type: "play", position: 600, timeScale: 0.5, seed: "fixed" });
});

test("next plays on from a pause marker and otherwise stops at the next one", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const steps = boardDocument({ animations: { intro: { duration: 1_000, markers: [{ at: 300, pause: true }] } } });
	const editor = createBoardEditor({ document: steps });
	let playback: BoardPlaybackSnapshot | null = null;
	const transport = createBoardTransport({ editor, send(command) {
		playback = nextLocalPlayback(playback, command, steps);
		transport.setPlayback(playback);
		return playback;
	} });
	t.after(transport.destroy);
	const after = (ms: number) => {
		t.mock.timers.tick(ms);
		transport.setPlayback(playback && { ...playback });
		return transport.getSnapshot();
	};
	transport.play();
	transport.next();
	assert.partialDeepStrictEqual(after(50), { time: 300, playing: false, held: true });
	transport.next();
	assert.partialDeepStrictEqual(after(100), { time: 400, playing: true, held: false });
});
