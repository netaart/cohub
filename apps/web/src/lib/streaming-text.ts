export type StreamingTextSnapshot = {
	stableText: string;
	tailText: string;
};

export function splitStreamingText(
	previousText: string,
	currentText: string,
	active: boolean,
): StreamingTextSnapshot {
	if (!currentText) return { stableText: "", tailText: "" };
	if (!active || !previousText || !currentText.startsWith(previousText)) {
		return { stableText: currentText, tailText: "" };
	}
	return {
		stableText: previousText,
		tailText: currentText.slice(previousText.length),
	};
}
