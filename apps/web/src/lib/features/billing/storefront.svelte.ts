import { isHosted, onHostEvent, readyHost } from "#lib/host-bridge.ts";
import { announceBillingChange } from "./refresh.ts";

// Wait for the host handshake before offering an external checkout in a WebView.
let channel = $state<"loading" | "web" | "apple" | "unavailable">(
	isHosted() ? "loading" : "web",
);
if (channel === "loading") {
	void readyHost().then((host) => {
		if (!host) {
			channel = "unavailable";
		} else if (host.capabilities.includes("billing.apple")) {
			channel = "apple";
			onHostEvent((event) => {
				if (event.name === "billing.changed") announceBillingChange();
			});
		} else {
			channel = host.platform === "ios" ? "unavailable" : "web";
		}
	});
}

export function storefront() {
	return channel;
}
