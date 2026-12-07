import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(
	new URL("../lib/components/app/AppSurface.svelte", import.meta.url),
	"utf8",
);

test("frame messages wait for the embedded handshake and a resolved origin", () => {
	assert.match(source, /let runtimeReady = \$state\(false\)/);
	assert.match(
		source,
		/if \(!runtimeReady\) return;\s+postFrameMessage\(payload\)/,
	);
	assert.match(source, /parseAppRuntimeReady\(event\.data\)/);
	assert.match(source, /if \(!isFirstLoad\) runtimeReady = false;/);
	assert.match(
		source,
		/surfaceHost\?\.reset\(\);\s+postFrameMessage\(buildAppRuntimeAnnounce\(\)\);\s+if \(onNavigationOpen\) postFrameMessage\(buildAppNavigationIntercept\(\[page\.url\.origin\]\)\);\s+reportReady\(\);/,
	);
	assert.match(
		source,
		/function postFrameMessage[\s\S]*?if \(!frameOrigin\) return/,
	);
});

test("App frames delegate only low-risk capabilities, without pointer lock in the background", () => {
	assert.match(
		source,
		/const BASE_FRAME_PERMISSIONS\s*=\s*"clipboard-read; clipboard-write; fullscreen; web-share"/,
	);
	assert.match(source, /<iframe[\s\S]*?allow=\{framePermissions\}/);
	assert.match(
		source,
		/allow-modals\$\{isBackground \? "" : " allow-pointer-lock"\}/,
	);
});

test("App authorization receives the mounted surface mode", () => {
	assert.match(source, /authorizationContext: \{ surface: mode \}/);
});
