import {
	copyRichToClipboard,
	copyTextToClipboard,
	type RichClipboardContent,
} from "#lib/clipboard.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const feedback = new WeakMap<HTMLButtonElement, { reset?: number }>();

export async function copyWithFeedback(
	button: HTMLButtonElement,
	content: string | RichClipboardContent,
) {
	const previous = feedback.get(button);
	if (previous?.reset) window.clearTimeout(previous.reset);
	const attempt = { reset: 0 };
	feedback.set(button, attempt);
	const copying =
		typeof content === "string"
			? copyTextToClipboard(content)
			: copyRichToClipboard(content);
	const copied = await copying.then(
		() => true,
		() => false,
	);
	if (feedback.get(button) !== attempt || !button.isConnected) return;
	const locale = getLocale();
	const label = copied
		? m.copied({}, { locale })
		: m.copy_failed({}, { locale });
	button.classList.toggle("copied", copied);
	button.classList.toggle("copy-failed", !copied);
	button.setAttribute("aria-label", label);
	button.title = label;
	attempt.reset = window.setTimeout(() => {
		feedback.delete(button);
		button.classList.remove("copied", "copy-failed");
		button.title = button.dataset.copyLabel ?? "";
		button.setAttribute("aria-label", button.title);
	}, 1400);
}
