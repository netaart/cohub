import { authStore } from "#lib/stores/auth.svelte.ts";

/**
 * User-scoped cache partition key.
 *
 * Priority:
 * 1. Backend userUuid (stable product identity)
 * 2. Auth subject (`claims.sub`) when authenticated but /api/me is unavailable
 * 3. `guest` only for truly unauthenticated visitors
 *
 * Never share authenticated private data under a global `guest` key.
 */
export function getCacheUserKey() {
	if (authStore.userUuid) return authStore.userUuid;
	const subject =
		typeof authStore.claims?.sub === "string"
			? authStore.claims.sub.trim()
			: "";
	if (subject) return `sub:${subject}`;
	// A hosted surface never reads ID token claims, so the host-reported subject
	// stands in for them here. Without this an authenticated native session would
	// silently fall back to the shared `guest` partition.
	const hostSubject = authStore.hostSubjectKey;
	if (hostSubject) return hostSubject;
	return "guest";
}

/**
 * Whether user-scoped cache IO is safe under the current identity.
 * Authenticated sessions without any isolatable key must not read/write `guest`.
 */
export function canUseUserScopedCache(userKey = getCacheUserKey()) {
	if (userKey !== "guest") return true;
	return !authStore.isAuthenticated;
}

export function loadedCacheUserKey(): string | undefined {
	if (!authStore.loaded) return undefined;
	const userKey = getCacheUserKey();
	return canUseUserScopedCache(userKey) ? userKey : undefined;
}

/**
 * Prefer this for IndexedDB / localStorage IO that is user-scoped.
 * Waits for auth hydration so cold start does not briefly use the wrong key.
 */
export async function getCacheUserKeyAsync() {
	await authStore.ensureLoaded();
	return getCacheUserKey();
}

export function encodeKeyPart(value: string) {
	return encodeURIComponent(value);
}

export function spaceRecordKey(userKey: string, spaceId: string) {
	return [userKey, spaceId].map(encodeKeyPart).join(":");
}

export function sessionListKey(userKey: string, spaceId: string) {
	return [userKey, spaceId, "recent"].map(encodeKeyPart).join(":");
}

export function userSessionListKey(userKey: string, scope: string) {
	return [userKey, "user", "sessions", "chats", scope]
		.map(encodeKeyPart)
		.join(":");
}

export function pinnedSessionsKey(userKey: string) {
	return [userKey, "user", "sessions", "pinned"].map(encodeKeyPart).join(":");
}

export function sessionListIndexKey(userKey: string, spaceId: string) {
	return [userKey, spaceId, "recent", "index"].map(encodeKeyPart).join(":");
}

export function sessionDetailKey(
	userKey: string,
	spaceId: string,
	sessionId: string,
) {
	return [userKey, spaceId, sessionId, "detail"].map(encodeKeyPart).join(":");
}

export function labelTreeKey(userKey: string, spaceId: string) {
	return [userKey, spaceId, "labels"].map(encodeKeyPart).join(":");
}

export function labelItemsKey(
	userKey: string,
	spaceId: string,
	labelId: string,
) {
	return [userKey, spaceId, labelId, "items-v2"].map(encodeKeyPart).join(":");
}

export function resourceLabelsKey(
	userKey: string,
	spaceId: string,
	resourceType: string,
	resourceRef: string,
) {
	return [userKey, spaceId, resourceType, resourceRef]
		.map(encodeKeyPart)
		.join(":");
}

export function userProfileKey(userKey: string, userUuid: string) {
	return [userKey, "user-profile", userUuid].map(encodeKeyPart).join(":");
}

export function filePendingDraftKey(
	userKey: string,
	spaceId: string,
	path: string,
) {
	return [userKey, spaceId, path, "file-draft"].map(encodeKeyPart).join(":");
}

export function boardPlaySaveKey(
	userKey: string,
	appId: string,
	versionId: string,
) {
	return [userKey, appId, versionId, "board-play"].map(encodeKeyPart).join(":");
}

export function boardManifestKey(
	userKey: string,
	spaceId: string,
	sourceKey: string,
	path: string,
) {
	return [userKey, spaceId, sourceKey, path, "board-manifest"]
		.map(encodeKeyPart)
		.join(":");
}

export function taskRunKey(
	userKey: string,
	spaceId: string,
	taskRunId: string,
) {
	return [userKey, spaceId, taskRunId].map(encodeKeyPart).join(":");
}

export function sessionFilesKey(
	userKey: string,
	spaceId: string,
	sessionId: string,
) {
	return [userKey, spaceId, sessionId, "files"].map(encodeKeyPart).join(":");
}

export function sessionTurnsKey(
	userKey: string,
	spaceId: string,
	sessionId: string,
) {
	return [userKey, spaceId, sessionId, "turns-v2"].map(encodeKeyPart).join(":");
}

export function sessionGenerationSnapshotKey(
	userKey: string,
	spaceId: string,
	sessionId: string,
) {
	return [userKey, spaceId, sessionId, "generation"]
		.map(encodeKeyPart)
		.join(":");
}

export function spaceFsDirKey(
	userKey: string,
	spaceId: string,
	dirPath: string,
) {
	return [userKey, spaceId, normalizeDirPath(dirPath)]
		.map(encodeKeyPart)
		.join(":");
}

export function spaceFsEpochKey(userKey: string, spaceId: string) {
	return [userKey, spaceId, "fs-epoch"].map(encodeKeyPart).join(":");
}

export function normalizeDirPath(dirPath: string) {
	return dirPath.trim().replace(/^\/+|\/+$/g, "");
}

export function viewerLikeKey(
	userKey: string,
	resourceType: string,
	resourceId: string,
) {
	return [userKey, "like", resourceType, resourceId]
		.map(encodeKeyPart)
		.join(":");
}

export function appDomainsKey(userKey: string, spaceId: string, appId: string) {
	return [userKey, spaceId, appId, "domains"].map(encodeKeyPart).join(":");
}

export function spaceResourceListKey(
	userKey: string,
	spaceId: string,
	kind: string,
) {
	return [userKey, spaceId, kind, "list"].map(encodeKeyPart).join(":");
}
