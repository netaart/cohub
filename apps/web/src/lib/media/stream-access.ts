import type { ResolvedFile } from "@neta-art/cohub/media";

/** Keep a working stream (including its buffered bytes) until access actually fails. */
export function streamAccess(
	initial: ResolvedFile,
	resolve: () => Promise<ResolvedFile | null>,
	onFailure?: () => void,
) {
	if (initial.urlExpiresAt === undefined && !onFailure) return;
	return (element: HTMLMediaElement) => {
		let current = initial;
		let disposed = false;
		let pending = false;
		let resume: (() => void) | undefined;

		async function recover() {
			if (pending) return;
			if (
				current.urlExpiresAt === undefined ||
				current.urlExpiresAt > Date.now() + 60_000
			) {
				onFailure?.();
				return;
			}
			pending = true;
			const { currentTime, playbackRate } = element;
			const next = await resolve().catch(() => null);
			if (disposed || !element.isConnected) return;
			pending = false;
			if (
				!next ||
				next.url === current.url ||
				(next.urlExpiresAt !== undefined &&
					next.urlExpiresAt <= Date.now() + 60_000)
			) {
				onFailure?.();
				return;
			}
			const sameVersion =
				current.readVersion && current.readVersion === next.readVersion;
			const playing = !element.paused;
			current = next;
			resume = () => {
				if (!sameVersion) return;
				element.playbackRate = playbackRate;
				if (currentTime > 0) element.currentTime = currentTime;
				if (playing) void element.play().catch(() => {});
			};
			element.addEventListener("loadedmetadata", resume, { once: true });
			element.src = next.url;
		}

		element.addEventListener("error", recover);
		return () => {
			disposed = true;
			element.removeEventListener("error", recover);
			if (resume) element.removeEventListener("loadedmetadata", resume);
		};
	};
}
