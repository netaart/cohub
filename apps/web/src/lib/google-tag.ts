const GOOGLE_TAG_ID = "G-FR6ZHM6RKB";
/** Measurement path of Cloudflare's Google tag gateway on cohub.live. */
const GOOGLE_TAG_SRC = "/analytics/";

type TagWindow = Pick<Window, "addEventListener" | "setTimeout"> & {
	document: Pick<Document, "readyState" | "querySelector" | "createElement"> & {
		head: Pick<HTMLHeadElement, "append">;
	};
	requestIdleCallback?: Window["requestIdleCallback"];
	google_tags_first_party?: unknown[];
	dataLayer?: unknown[];
	gtag?: (...args: unknown[]) => void;
};

/** True when the page already has the tag, e.g. injected by Cloudflare's gateway. */
function hasGoogleTag(win: TagWindow): boolean {
	return (
		win.google_tags_first_party !== undefined ||
		win.document.querySelector(`script[src^="${GOOGLE_TAG_SRC}"]`) !== null
	);
}

/** Same tag Cloudflare's gateway injects, unless the page already has it. */
export function loadGoogleTag(win: TagWindow): void {
	if (hasGoogleTag(win)) return;
	win.google_tags_first_party = [GOOGLE_TAG_ID];
	win.dataLayer ??= [];
	const dataLayer = win.dataLayer;
	win.gtag = function gtag() {
		// biome-ignore lint/complexity/noArguments: gtag.js only reads Arguments objects.
		dataLayer.push(arguments);
	};
	win.gtag("js", new Date());
	// Cloudflare's developer ID, so hits stay identical to the gateway's injected tag.
	win.gtag("set", "developer_id.dYzg1YT", true);
	win.gtag("config", GOOGLE_TAG_ID);
	const script = win.document.createElement("script");
	script.async = true;
	script.src = GOOGLE_TAG_SRC;
	win.document.head.append(script);
}

/** Loads the tag after the page has loaded and the main thread is idle. */
export function loadGoogleTagWhenIdle(win: TagWindow): void {
	const schedule = () => {
		if (win.requestIdleCallback)
			win.requestIdleCallback(() => loadGoogleTag(win), { timeout: 4000 });
		else win.setTimeout(() => loadGoogleTag(win), 1000);
	};
	if (win.document.readyState === "complete") schedule();
	else win.addEventListener("load", schedule, { once: true });
}
