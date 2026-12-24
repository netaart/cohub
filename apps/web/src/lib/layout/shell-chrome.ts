export type ShellChrome = "workspace" | "reader";
export type SpaceAccessLevel = "full" | "minimal";

export function resolveShellChrome(input: {
	spaceId: string | null;
	sessionId: string | null;
	isAuthenticated: boolean;
	access: { spaceId: string; level: SpaceAccessLevel } | null;
}): ShellChrome {
	if (!input.spaceId || !input.sessionId || input.sessionId === "new")
		return "workspace";
	if (!input.isAuthenticated) return "reader";
	return input.access?.spaceId === input.spaceId &&
		input.access.level === "minimal"
		? "reader"
		: "workspace";
}
