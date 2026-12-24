import type { SessionScrollAnchor } from "./session-scroll-controller.svelte.ts";

export type SessionScrollTail = { tail: true; updatedAt: number };

export type SessionScrollRecord = SessionScrollAnchor | SessionScrollTail;

export type SessionScrollHead = { head: true; turnSequence: number };

export type SessionScrollRestoreTarget = (
	| SessionScrollAnchor
	| SessionScrollHead
) & { sessionId: string };

export type SessionScrollEntry =
	| { kind: "anchor"; anchor: SessionScrollAnchor }
	| { kind: "tail" }
	| { kind: "head" }
	| { kind: "pending" };

export function isSessionScrollTail(
	value: unknown,
): value is SessionScrollTail {
	if (!value || typeof value !== "object") return false;
	const record = value as Partial<SessionScrollTail>;
	return (
		record.tail === true &&
		typeof record.updatedAt === "number" &&
		Number.isFinite(record.updatedAt)
	);
}

export function isSessionScrollHead(
	target: SessionScrollRestoreTarget,
): target is SessionScrollHead & { sessionId: string } {
	return "head" in target;
}

export function resolveSessionScrollDefault(input: {
	canPrompt: boolean | null;
	headLoaded: boolean;
}): "head" | "tail" | null {
	if (input.canPrompt === null) return null;
	return !input.canPrompt && input.headLoaded ? "head" : "tail";
}

export function resolveSessionScrollEntry(
	record: SessionScrollRecord | undefined,
	defaultTarget: "head" | "tail" | null,
): SessionScrollEntry {
	if (record && isSessionScrollTail(record)) return { kind: "tail" };
	if (record) return { kind: "anchor", anchor: record };
	return { kind: defaultTarget ?? "pending" };
}
