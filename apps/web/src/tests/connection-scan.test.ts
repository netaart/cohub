import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	Connection,
	ConnectionAuthorizationStatus,
} from "@neta-art/cohub";
import { register } from "tsx/esm/api";
import type { ScanUpdate } from "../lib/features/connections/connection-scan.ts";

register();
const { HttpError } = await import("@neta-art/cohub");
const { followScan } = await import(
	"../lib/features/connections/connection-scan.ts"
);

type Answer = ConnectionAuthorizationStatus["state"] | Error;

const connection = { id: "conn-1", connector: "wechat" } as Connection;
const notFound = () => new HttpError("Authorization not found", 404, {});

function status(
	state: ConnectionAuthorizationStatus["state"],
	error: string | null = null,
): ConnectionAuthorizationStatus {
	return {
		id: "auth-1",
		connector: "wechat",
		state,
		connection: state === "completed" ? connection : null,
		error,
	};
}

function follow(options: {
	polls: Answer[];
	submits?: Answer[];
	expiresInMs?: number;
}) {
	const calls: string[] = [];
	const updates: ScanUpdate[] = [];
	let settle!: () => void;
	const settled = new Promise<void>((resolve) => {
		settle = resolve;
	});
	const answer = (queue: Answer[], call: string) => {
		calls.push(call);
		const next = queue.shift();
		if (next === undefined) throw new Error(`unexpected ${call}`);
		if (next instanceof Error) throw next;
		return status(next, next === "failed" ? "code_blocked" : null);
	};
	const handle = followScan(
		{
			getAuthorization: async () => answer(options.polls, "poll"),
			submitAuthorizationCode: async (_id, code) =>
				answer(options.submits ?? [], `submit ${code}`),
		},
		{
			id: "auth-1",
			connector: "wechat",
			url: "https://example.test/qr",
			expiresAt: new Date(
				Date.now() + (options.expiresInMs ?? 600_000),
			).toISOString(),
		},
		(update) => {
			updates.push(update);
			if (
				update.state === "completed" ||
				update.state === "failed" ||
				update.state === "code_required"
			)
				settle();
		},
		async () => {},
	);
	return { handle, calls, updates, settled };
}

test("polls one request at a time until the sign-in completes", async () => {
	const scan = follow({ polls: ["pending", "consented", "completed"] });
	await scan.settled;
	assert.deepEqual(scan.calls, ["poll", "poll", "poll"]);
	assert.deepEqual(scan.updates, [
		{ state: "pending" },
		{ state: "consented" },
		{ state: "completed", connection },
	]);
});

test("rests while a code is required and resumes after it is sent", async () => {
	const scan = follow({
		polls: ["code_required", "completed"],
		submits: ["code_required", "consented"],
	});
	await scan.settled;
	assert.deepEqual(scan.calls, ["poll"]);

	await scan.handle.submitCode("1111");
	assert.deepEqual(scan.calls, ["poll", "submit 1111"]);
	assert.deepEqual(scan.updates.at(-1), {
		state: "code_required",
		problem: "code_rejected",
	});

	await scan.handle.submitCode("2222");
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(scan.calls, ["poll", "submit 1111", "submit 2222", "poll"]);
	assert.deepEqual(scan.updates.at(-1), { state: "completed", connection });
});

test("keeps the code step when the code could not be sent", async () => {
	const scan = follow({
		polls: ["code_required"],
		submits: [new HttpError("busy", 409, {})],
	});
	await scan.settled;
	await scan.handle.submitCode("1234");
	assert.deepEqual(scan.updates.at(-1), {
		state: "code_required",
		problem: "code_unsent",
	});
});

test("reports the reason a sign-in failed", async () => {
	const scan = follow({ polls: ["pending", "failed"] });
	await scan.settled;
	assert.deepEqual(scan.updates.at(-1), {
		state: "failed",
		reason: "code_blocked",
	});
});

test("treats a missing or overdue authorization as expired", async () => {
	const missing = follow({ polls: ["pending", notFound()] });
	await missing.settled;
	assert.deepEqual(missing.updates.at(-1), {
		state: "failed",
		reason: "expired",
	});

	const overdue = follow({ polls: [], expiresInMs: -1 });
	await overdue.settled;
	assert.deepEqual(overdue.calls, []);
	assert.deepEqual(overdue.updates, [{ state: "failed", reason: "expired" }]);
});

test("retries a poll that could not reach the server, then gives up", async () => {
	const offline = () => new TypeError("Failed to fetch");
	const recovered = follow({ polls: [offline(), offline(), "completed"] });
	await recovered.settled;
	assert.deepEqual(recovered.updates, [{ state: "completed", connection }]);

	const down = follow({ polls: [offline(), offline(), offline()] });
	await down.settled;
	assert.deepEqual(down.updates, [{ state: "failed", reason: "unreachable" }]);
});

test("reports nothing after it is stopped", async () => {
	let release!: (value: ConnectionAuthorizationStatus) => void;
	const updates: ScanUpdate[] = [];
	const handle = followScan(
		{
			getAuthorization: () =>
				new Promise((resolve) => {
					release = resolve;
				}),
			submitAuthorizationCode: async () => status("pending"),
		},
		{
			id: "auth-1",
			connector: "wechat",
			url: "https://example.test/qr",
			expiresAt: new Date(Date.now() + 600_000).toISOString(),
		},
		(update) => updates.push(update),
		async () => {},
	);
	handle.stop();
	release(status("completed"));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(updates, []);
});
