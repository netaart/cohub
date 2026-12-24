export const MEDIUM_SHELL_MIN_WIDTH_PX = 680;

export const DESKTOP_SHELL_MIN_WIDTH_PX = 960;
export const COMPACT_SHELL_MAX_WIDTH_PX = DESKTOP_SHELL_MIN_WIDTH_PX - 1;

export const SHORT_VIEWPORT_MAX_HEIGHT_PX = 480;
export const ULTRA_SHORT_VIEWPORT_MAX_HEIGHT_PX = 340;

export function isCompactShellWidth(width: number) {
	return width <= COMPACT_SHELL_MAX_WIDTH_PX;
}

export function isDesktopShellWidth(width: number) {
	return width >= DESKTOP_SHELL_MIN_WIDTH_PX;
}

export function isShortViewportHeight(height: number) {
	return height > 0 && height <= SHORT_VIEWPORT_MAX_HEIGHT_PX;
}

export function isUltraShortViewportHeight(height: number) {
	return height > 0 && height <= ULTRA_SHORT_VIEWPORT_MAX_HEIGHT_PX;
}
