import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { compileModule } from "svelte/compiler";
import ts from "typescript";

type SvelteClient = {
	state<T>(value: T): unknown;
	get<T>(source: unknown): T;
	set(source: unknown, value: unknown): void;
	effect_root(fn: () => void): () => void;
	flush(): void;
};
// The client runtime ships without type declarations.
const $ = (await import("svelte/internal/client" as string)) as SvelteClient;

class HttpError extends Error {
	status: number;
	code?: string;
	body?: unknown;
	constructor(status: number, code?: string, body?: unknown) {
		super(code ?? `HTTP ${status}`);
		this.status = status;
		this.code = code;
		this.body = body;
	}
}

const suspendedSpaces = new Set<string>();
const cachedSpaces: { id: string; suspendedAt: string | null }[] = [];
const checks: { id: string; settle: (error?: unknown) => void }[] = [];

async function loadWorkspaceAccess(t: import("node:test").TestContext) {
	const filename = new URL(
		"../lib/access/workspace-access.svelte.ts",
		import.meta.url,
	);
	const target = `${filename.href}?client`;
	for (const [path, namedExports] of [
		["@neta-art/cohub", { HttpError }],
		[
			"../lib/features/session-chat/space-channel.ts",
			{ subscribeSpaceChannel: () => () => {} },
		],
		[
			"../lib/features/sessions/chats-inbox.svelte.ts",
			{
				chatsInbox: {
					suspendedSpaces,
					markAvailable: (id: string) => suspendedSpaces.delete(id),
					markSuspended: (id: string) => suspendedSpaces.add(id),
				},
			},
		],
		[
			"../lib/sdk.ts",
			{
				sdk: {
					spaces: {
						availability: (id: string) =>
							new Promise<void>((resolve, reject) =>
								checks.push({
									id,
									settle: (error) => (error ? reject(error) : resolve()),
								}),
							),
					},
				},
			},
		],
		[
			"../lib/stores/space-list-cache.ts",
			{ getCachedSpaceList: () => cachedSpaces },
		],
	] as const)
		t.mock.module(path, { namedExports });
	const hooks = registerHooks({
		load(url, context, next) {
			if (url !== target) return next(url, context);
			const source = ts.transpileModule(readFileSync(filename, "utf8"), {
				compilerOptions: {
					target: ts.ScriptTarget.ESNext,
					module: ts.ModuleKind.ESNext,
				},
			}).outputText;
			return {
				format: "module",
				shortCircuit: true,
				source: compileModule(source, {
					filename: filename.pathname,
					generate: "client",
				}).js.code,
			};
		},
	});
	t.after(() => hooks.deregister());
	const previousDocument = Object.getOwnPropertyDescriptor(
		globalThis,
		"document",
	);
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: {
			hidden: false,
			addEventListener() {},
			removeEventListener() {},
		},
	});
	t.after(() => {
		if (previousDocument)
			Object.defineProperty(globalThis, "document", previousDocument);
		else Reflect.deleteProperty(globalThis, "document");
	});
	const module = await import(target);
	return module.createWorkspaceAccess as (spaceId: () => string | null) => {
		readonly state: { kind: string };
	};
}

function mount(
	createWorkspaceAccess: Awaited<ReturnType<typeof loadWorkspaceAccess>>,
	initial: { spaceId: string },
) {
	const route = $.state(initial);
	let access!: ReturnType<typeof createWorkspaceAccess>;
	const destroy = $.effect_root(() => {
		access = createWorkspaceAccess(
			() => $.get<{ spaceId: string }>(route).spaceId,
		);
	});
	$.flush();
	return {
		get state() {
			return access.state.kind;
		},
		navigate(next: { spaceId: string }) {
			$.set(route, next);
			$.flush();
		},
		destroy,
	};
}

const settled = () => new Promise((resolve) => setTimeout(resolve));

test("workspace access renders cached content and only blocks on a definite answer", async (t) => {
	const createWorkspaceAccess = await loadWorkspaceAccess(t);

	const view = mount(createWorkspaceAccess, { spaceId: "a" });
	try {
		assert.equal(view.state, "full", "unverified Spaces are not blocked");
		assert.deepEqual(
			checks.map((check) => check.id),
			["a"],
		);

		checks[0].settle();
		await settled();
		view.navigate({ spaceId: "a" });
		assert.equal(checks.length, 1, "same Space in a new route object");
		assert.equal(view.state, "full");

		view.navigate({ spaceId: "b" });
		assert.equal(view.state, "full");
		checks[1].settle(new Error("offline"));
		await settled();
		assert.equal(view.state, "full", "transient failures keep content");

		view.navigate({ spaceId: "c" });
		checks[2].settle(new HttpError(403, "space_suspended", { spaceId: "c" }));
		await settled();
		assert.equal(view.state, "suspended");
		assert.ok(suspendedSpaces.has("c"));

		suspendedSpaces.add("d");
		view.navigate({ spaceId: "d" });
		assert.equal(view.state, "suspended", "known suspension blocks at once");

		cachedSpaces.push({ id: "e", suspendedAt: "2026-12-15T00:00:00Z" });
		view.navigate({ spaceId: "e" });
		assert.equal(view.state, "suspended", "cached suspension blocks at once");
		checks.at(-1)?.settle();
		await settled();
		assert.equal(view.state, "full", "server restoration wins over cache");
	} finally {
		view.destroy();
	}
});
