import { nativeDeployment } from "@cohub/protocol/native-apps";
import Bowser from "bowser";

const CDN = "https://public.cohub.live";

export const DOWNLOAD_PLATFORMS = [
	"macos",
	"windows",
	"linux",
	"android",
] as const;
export type DownloadPlatform = (typeof DOWNLOAD_PLATFORMS)[number];

export type DownloadFile = { label: "arm64" | "x64" | null; url: string };

export const NATIVE_DOWNLOADS: Record<DownloadPlatform, DownloadFile[]> = {
	macos: [
		{ label: "arm64", url: `${CDN}/desktop/macos/prod/arm64/Cohub.dmg` },
		{ label: "x64", url: `${CDN}/desktop/macos/prod/x64/Cohub.dmg` },
	],
	windows: [
		{ label: null, url: `${CDN}/desktop/windows/prod/x64/Cohub-Setup.exe` },
	],
	linux: [{ label: null, url: `${CDN}/desktop/linux/prod/x64/Cohub.AppImage` }],
	android: [{ label: null, url: `${CDN}/android/release/latest.apk` }],
};

export const GOOGLE_PLAY_URL = `https://play.google.com/store/apps/details?id=${nativeDeployment("prod")?.android.packageName}`;
export const RELEASES_URL = "https://github.com/netaart/cohub/releases/latest";

export function downloadPath(zh: boolean): string {
	return zh ? "/zh/download" : "/download";
}

export function detectDownloadPlatform(
	userAgent: string,
	touchPoints = 0,
): DownloadPlatform | null {
	if (!userAgent) return null;
	switch (Bowser.getParser(userAgent).getOSName(true)) {
		case "macos":
			// iPadOS Safari reports itself as a Mac; only a real Mac has no touch screen.
			return touchPoints > 1 ? null : "macos";
		case "windows":
			return "windows";
		case "linux":
			return "linux";
		case "android":
			return "android";
		default:
			return null;
	}
}
