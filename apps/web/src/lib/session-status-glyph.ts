import type {
	StatusGlyphMotion,
	StatusGlyphShape,
	StatusGlyphTone,
} from "#lib/components/StatusGlyph.svelte";
import type { SessionRowStatusKind } from "#lib/session-activity.ts";

export type SessionStatusGlyph = {
	shape: StatusGlyphShape;
	tone: StatusGlyphTone;
	motion?: StatusGlyphMotion;
	soft?: boolean;
};

const GLYPHS: Record<
	Exclude<SessionRowStatusKind, "idle" | "unread">,
	SessionStatusGlyph
> = {
	approval: { shape: "dot", tone: "warning" },
	ask: { shape: "dot", tone: "warning" },
	running: { shape: "dots", tone: "activity", motion: "active" },
	queued: { shape: "dots", tone: "muted", soft: true },
	stopping: { shape: "dots", tone: "muted", motion: "slow" },
	failed: { shape: "ring", tone: "error" },
	lost: { shape: "ring", tone: "warning", soft: true },
};

export function sessionStatusGlyph(
	kind: SessionRowStatusKind,
): SessionStatusGlyph | null {
	return kind === "idle" || kind === "unread" ? null : GLYPHS[kind];
}
