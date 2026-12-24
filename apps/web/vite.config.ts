import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import adapter from "@sveltejs/adapter-cloudflare";
import type { Adapter } from "@sveltejs/kit";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import {
	defaultClientConditions,
	defaultServerConditions,
	defineConfig,
	loadEnv,
	type Plugin,
} from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { APP_SHELL_ROUTES } from "./src/lib/app-shell-routes.ts";

/** Keep each Shiki language/theme package as its own cacheable chunk. */
function shikiPackageChunkName(id: string) {
	const normalized = id.replaceAll("\\", "/");
	const languageMatch = normalized.match(
		/@shikijs\/langs\/dist\/([^/?]+)\.mjs/,
	);
	if (languageMatch?.[1]) return `shiki-lang-${languageMatch[1]}`;

	const themeMatch = normalized.match(/@shikijs\/themes\/dist\/([^/?]+)\.mjs/);
	if (themeMatch?.[1]) return `shiki-theme-${themeMatch[1]}`;

	return null;
}

function buildInfo() {
	const [latest] = JSON.parse(
		readFileSync(
			new URL("./src/lib/changelog/entries.json", import.meta.url),
			"utf8",
		),
	) as { tags?: string[] }[];
	let commit = process.env.GITHUB_SHA || null;
	try {
		commit ??= execFileSync("git", ["rev-parse", "HEAD"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {}
	return {
		release: latest?.tags?.[0] ?? null,
		commit: commit?.slice(0, 7) || null,
	};
}

const pwaForClient = ({
	transformIndexHtml: _,
	...plugin
}: Plugin): Plugin => ({
	...plugin,
	applyToEnvironment: (environment) => environment.name === "client",
});

const clientOutDir = ".svelte-kit/output/client";

const APP_SHELL_URL = "/app-shell";

function adapterWithAppShell(): Adapter {
	const cloudflare = adapter({ config: "./wrangler.adapter.toml" });
	return {
		...cloudflare,
		async adapt(builder) {
			await builder.generateFallback(
				join(builder.getClientDirectory(), `${APP_SHELL_URL}.html`),
			);
			await cloudflare.adapt(builder);
		},
	};
}

const PRECACHE_BUDGET_BYTES = 24 * 1024 * 1024;

function staticallyImportedChunks(): Set<string> {
	const manifest = JSON.parse(
		readFileSync(join(clientOutDir, ".vite/manifest.json"), "utf8"),
	) as Record<string, { file: string; isEntry?: boolean; imports?: string[] }>;
	const files = new Set<string>();
	const visit = (key: string) => {
		const chunk = manifest[key];
		if (!chunk || files.has(chunk.file)) return;
		files.add(chunk.file);
		for (const imported of chunk.imports ?? []) visit(imported);
	};
	for (const [key, chunk] of Object.entries(manifest))
		if (chunk.isEntry) visit(key);
	return files;
}

const docsProductDir = fileURLToPath(
	new URL("../../docs/product", import.meta.url),
);

export default defineConfig(({ mode }) => {
	// Dev deployments build unminified with sourcemaps so runtime stack traces
	// stay readable (DevTools maps frames back to original sources). The deploy
	// workflow writes PUBLIC_COHUB_ENV into .env before running `pnpm build`.
	const prodDeploy =
		loadEnv(mode, process.cwd(), "").PUBLIC_COHUB_ENV === "prod";
	const appVersion = Date.now().toString(36);

	return {
		define: { __COHUB_BUILD__: JSON.stringify(buildInfo()) },
		resolve: {
			conditions: ["source", ...defaultClientConditions],
			alias: [
				{
					find: /^\$docs-product\/(.*)$/,
					replacement: `${docsProductDir}/$1`,
				},
			],
		},
		ssr: {
			resolve: { conditions: ["source", ...defaultServerConditions] },
		},
		dev: {
			sourcemap: {
				js: true,
				css: true,
			},
		},
		server: {
			allowedHosts: true,
			// Product docs live outside apps/web; allow Vite to read them in dev.
			fs: {
				allow: [docsProductDir],
			},
		},
		environments: {
			client: {
				// Vite's default floor is Safari 16.4; iOS 16.0–16.3 still opens share
				// links, so lower newer syntax (e.g. class static blocks) for it.
				build: {
					target: ["chrome111", "edge111", "firefox114", "safari16", "ios16"],
				},
			},
		},
		build: {
			chunkSizeWarningLimit: 1200,
			minify: prodDeploy,
			sourcemap: !prodDeploy,
			rolldownOptions: {
				output: {
					codeSplitting: {
						groups: [
							{
								// Dynamic name: each matched package becomes its own chunk;
								// null means leave the module to automatic splitting.
								name: shikiPackageChunkName,
							},
						],
					},
				},
			},
		},
		plugins: [
			tailwindcss(),
			paraglideVitePlugin({
				project: "./project.inlang",
				outdir: "./src/lib/paraglide",
				outputStructure: "message-modules",
				emitTsDeclarations: true,
				strategy: ["globalVariable", "baseLocale"],
			}),
			sveltekit({
				// Build-only config: deployments wrap its Worker with `entry.worker.ts`.
				adapter: adapterWithAppShell(),
				output: { linkHeaderPreload: true },
				version: { name: appVersion, pollInterval: 0 },
			}),
			...VitePWA({
				outDir: clientOutDir,
				registerType: undefined,
				injectRegister: null,
				includeAssets: ["robots.txt", "pwa/*.png", "pwa/*.svg"],
				manifest: {
					name: "Cohub",
					short_name: "Cohub",
					description: "AI-powered space collaboration",
					// Stable light fallback for install/cold-start chrome. Runtime theme
					// synchronization handles the active shell and custom space themes.
					theme_color: "#FFFFFF",
					background_color: "#FFFFFF",
					display: "standalone",
					icons: [
						{
							src: "/pwa/icon-192x192.png",
							sizes: "192x192",
							type: "image/png",
						},
						{
							src: "/pwa/icon-512x512.png",
							sizes: "512x512",
							type: "image/png",
						},
						{
							src: "/pwa/icon-maskable-192x192.png",
							sizes: "192x192",
							type: "image/png",
							purpose: "maskable",
						},
						{
							src: "/pwa/icon-maskable-512x512.png",
							sizes: "512x512",
							type: "image/png",
							purpose: "maskable",
						},
					],
				},
				workbox: {
					globPatterns: [
						"**/*.{css,html,ico,png,svg,woff2}",
						"_app/immutable/{entry,nodes,chunks}/*.js",
					],
					globIgnores: ["app-shell.html"],
					maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
					manifestTransforms: [
						async (entries) => {
							const chunks = staticallyImportedChunks();
							const manifest = entries.filter(
								(entry) =>
									!entry.url.startsWith("_app/immutable/chunks/") ||
									chunks.has(entry.url),
							);
							const size = manifest.reduce((sum, entry) => sum + entry.size, 0);
							if (size > PRECACHE_BUDGET_BYTES)
								throw new Error(
									`Service worker precache is ${(size / 2 ** 20).toFixed(1)} MiB, over the ${PRECACHE_BUDGET_BYTES / 2 ** 20} MiB budget. Load the heaviest new static imports lazily, or raise PRECACHE_BUDGET_BYTES in vite.config.ts on purpose.`,
								);
							return { manifest, warnings: [] };
						},
					],
					additionalManifestEntries: [
						{ url: APP_SHELL_URL, revision: appVersion },
					],
					importScripts: ["notification-sw.js"],
					// A waiting worker would keep open pages on the old app shell.
					skipWaiting: true,
					clientsClaim: true,
					navigateFallback: APP_SHELL_URL,
					navigateFallbackAllowlist: [...APP_SHELL_ROUTES],
					runtimeCaching: [
						{
							// Last copy of each public page for offline launches; never auth returns.
							urlPattern: ({ request, url }) =>
								request.mode === "navigate" &&
								!/^\/(?:callback|app-auth|mobile)(?:\/|$)/.test(url.pathname),
							handler: "NetworkFirst",
							options: {
								cacheName: "pages",
								networkTimeoutSeconds: 3,
								cacheableResponse: { statuses: [200] },
								expiration: {
									maxEntries: 64,
									maxAgeSeconds: 60 * 60 * 24 * 30,
								},
								plugins: [
									{
										cacheKeyWillBeUsed: async ({ request }) => {
											const url = new URL(request.url);
											url.search = "";
											return url.href;
										},
									},
								],
							},
						},
						{
							urlPattern: ({ url }) =>
								url.pathname.startsWith("/_app/immutable/"),
							handler: "CacheFirst",
							options: {
								cacheName: "immutable-assets",
								expiration: {
									maxEntries: 600,
									maxAgeSeconds: 60 * 60 * 24 * 30,
									purgeOnQuotaError: true,
								},
							},
						},
					],
				},
			}).map(pwaForClient),
		],
	};
});
