import type { AppWindowState } from "@cohub/protocol/app-runtime";
import { parseAppWindowKey } from "./app-window-key.ts";
import { type WindowKind, workspaceFileWindow } from "./window-route.ts";
import type { WindowSyncStatus } from "./window-sync-status.ts";

export type Window = {
	kind: WindowKind;
	key: string;
	label: string;
	title: string;
	syncStatus?: WindowSyncStatus;
	active: boolean;
};

export function activeWindowFilePath(
	kind: Window["kind"] | null,
	filePath: string | null,
	boardPath: string | null,
	appKey: string | null = null,
): string {
	if (kind === "file") return filePath ?? "";
	if (kind === "board") return boardPath ?? "";
	if (kind === "app" && appKey) return parseAppWindowKey(appKey)?.path ?? "";
	return "";
}

export function workspaceFilePreviewKind(path: string): "file" | "board" {
	return workspaceFileWindow(path).kind;
}

/** What an App tab shows for the state its App reported. */
export function appWindowSyncStatus(state: AppWindowState): WindowSyncStatus {
	if (state.status === "error") return "error";
	if (state.status === "saving") return "saving";
	return state.dirty ? "dirty" : "idle";
}
