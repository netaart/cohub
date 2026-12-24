import { HttpError, type Machine } from "@neta-art/cohub";
import { sdk } from "#lib/sdk.ts";

type Input = Parameters<typeof sdk.machines.displayInput>[1];
type Failure = "off" | "input" | "snapshot";

/** A capture holds the machine's screen for a moment, so agents need gaps between them. */
const FRAME_MS = 4_000;
/** After input, while its effect is still showing. */
const SETTLING_FRAME_MS = 1_000;
const SETTLING_MS = 8_000;
const RETRY_MS = 10_000;
/** Nobody has touched the page for this long: stop until they do. */
const IDLE_MS = 2 * 60_000;
const BUSY_RETRIES = 4;
const BUSY_WAIT_MS = 400;

/** Object URLs of the last frame of each machine, shown at once on the way back to it. */
const lastFrames = new Map<string, string>();

const status = (error: unknown) =>
	error instanceof HttpError ? error.status : null;

/** A machine's screen as a series of snapshots, one request at a time. */
export function createMachineScreen(
	machine: () => Pick<Machine, "id" | "name">,
) {
	const { id } = machine();
	let image = $state(lastFrames.get(id) ?? "");
	let fresh = $state(false);
	let failure = $state<Failure>();
	let busy = $state(false);
	let queue = $state.raw<{ input: Input; done: (sent: boolean) => void }[]>([]);
	let watching = false;
	let lastInput = 0;
	let lastActivity = Date.now();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const controller = new AbortController();
	const { signal } = controller;

	function show(url: string) {
		const previous = lastFrames.get(id);
		if (previous) URL.revokeObjectURL(previous);
		if (url) lastFrames.set(id, url);
		else lastFrames.delete(id);
		image = url;
		fresh = !!url;
	}

	/** A busy screen has not taken the input, so sending it again cannot repeat it. */
	async function deliver(input: Input) {
		for (let attempt = 0; ; attempt += 1) {
			try {
				return await sdk.machines.displayInput(machine(), input, signal);
			} catch (error) {
				if (status(error) !== 409 || attempt === BUSY_RETRIES) throw error;
				await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
				signal.throwIfAborted();
			}
		}
	}

	function dropQueue() {
		for (const { done } of queue) done(false);
		queue = [];
	}

	async function update() {
		if (busy || signal.aborted) return;
		clearTimeout(timer);
		busy = true;
		let next: Failure | undefined;
		try {
			while (queue[0]) {
				const { input, done } = queue[0];
				try {
					await deliver(input);
				} catch (error) {
					if (signal.aborted) return;
					next = status(error) === 403 ? "off" : "input";
					dropQueue();
					break;
				}
				lastInput = Date.now();
				queue = queue.slice(1);
				done(true);
			}
			if (next !== "off") {
				const shot = await sdk.machines.displaySnapshot(machine(), signal);
				if (signal.aborted) return;
				show(URL.createObjectURL(shot));
			}
		} catch (error) {
			if (signal.aborted) return;
			if (status(error) === 403) next = "off";
			else if (status(error) !== 409) next ??= "snapshot";
		} finally {
			busy = false;
		}
		if (next === "off") show("");
		failure = next;
		if (queue.length > 0) void update();
		else schedule();
	}

	function schedule() {
		clearTimeout(timer);
		if (!watching || signal.aborted || failure === "off") return;
		const now = Date.now();
		if (now - lastActivity > IDLE_MS) return;
		timer = setTimeout(
			() => void update(),
			failure === "snapshot"
				? RETRY_MS
				: now - lastInput < SETTLING_MS
					? SETTLING_FRAME_MS
					: FRAME_MS,
		);
	}

	return {
		get image() {
			return image;
		},
		/** The image is from this visit, not a frame kept from the last one. */
		get fresh() {
			return fresh;
		},
		get failure() {
			return failure;
		},
		get busy() {
			return busy;
		},
		get sending() {
			return queue.length > 0;
		},
		refresh() {
			lastActivity = Date.now();
			void update();
		},
		/** Resolves to whether the machine took the input. */
		send(input: Input) {
			lastActivity = Date.now();
			return new Promise<boolean>((done) => {
				queue = [...queue, { input, done }];
				void update();
			});
		},
		/** Frames keep coming only while someone can see them. */
		watch(visible: boolean) {
			if (visible === watching) return;
			watching = visible;
			if (visible) {
				lastActivity = Date.now();
				void update();
			} else clearTimeout(timer);
		},
		touch() {
			const idle = Date.now() - lastActivity > IDLE_MS;
			lastActivity = Date.now();
			if (idle && watching && failure !== "off") void update();
		},
		dispose() {
			controller.abort();
			clearTimeout(timer);
			dropQueue();
		},
	};
}
