import { updated } from "$app/state";

export function registerServiceWorker(): () => void {
	if (!("serviceWorker" in navigator)) return () => {};
	const container = navigator.serviceWorker;
	const checkVersion = () => void updated.check();
	const register = () => {
		container.register("/sw.js").catch((error) => {
			console.warn("[sw] Failed to register the service worker:", error);
		});
	};
	const registerWhenIdle = () => {
		if ("requestIdleCallback" in window)
			requestIdleCallback(register, { timeout: 5_000 });
		else setTimeout(register, 1_000);
	};

	container.addEventListener("controllerchange", checkVersion);
	if (document.readyState === "complete") registerWhenIdle();
	else window.addEventListener("load", registerWhenIdle, { once: true });
	return () => {
		container.removeEventListener("controllerchange", checkVersion);
		window.removeEventListener("load", registerWhenIdle);
	};
}
