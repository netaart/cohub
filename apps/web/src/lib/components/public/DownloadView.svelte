<script lang="ts">
import { Download } from "lucide-svelte";
import { onMount } from "svelte";
import PublicHeader from "#lib/components/PublicHeader.svelte";
import {
	type PublicLocale,
	resolvePublicLocale,
} from "#lib/i18n/public-locale.ts";
import {
	DOWNLOAD_PLATFORMS,
	type DownloadFile,
	type DownloadPlatform,
	detectDownloadPlatform,
	GOOGLE_PLAY_URL,
	NATIVE_DOWNLOADS,
	RELEASES_URL,
} from "#lib/native-downloads.ts";
import { m } from "#lib/paraglide/messages.js";
import { appJsonLd, canonicalUrl, defaultOgImage } from "#lib/seo.ts";
import { page } from "$app/state";

const locale = $derived<PublicLocale>(resolvePublicLocale(page.url.pathname));
const zh = $derived(locale === "zh-CN");
const title = $derived(m.download_seo_title({}, { locale }));
const description = $derived(m.download_seo_description({}, { locale }));
const canonical = $derived(
	canonicalUrl(page.url.origin, zh ? "/zh/download" : "/download"),
);
const jsonLd = $derived(
	appJsonLd({ origin: page.url.origin, description, locale: zh ? "zh" : "en" }),
);

const NAMES: Record<DownloadPlatform, string> = {
	macos: "macOS",
	windows: "Windows",
	linux: "Linux",
	android: "Android",
};

const copy = $derived<Record<DownloadPlatform, { body: string; meta: string }>>(
	{
		macos: {
			body: m.download_macos_body({}, { locale }),
			meta: m.download_macos_meta({}, { locale }),
		},
		windows: {
			body: m.download_windows_body({}, { locale }),
			meta: m.download_windows_meta({}, { locale }),
		},
		linux: {
			body: m.download_linux_body({}, { locale }),
			meta: m.download_linux_meta({}, { locale }),
		},
		android: {
			body: m.download_android_body({}, { locale }),
			meta: m.download_android_meta({}, { locale }),
		},
	},
);

let current = $state<DownloadPlatform | null>(null);
onMount(() => {
	current = detectDownloadPlatform(
		navigator.userAgent,
		navigator.maxTouchPoints,
	);
});

function fileLabel(file: DownloadFile): string {
	if (file.label === "arm64") return m.download_macos_arm64({}, { locale });
	if (file.label === "x64") return m.download_macos_x64({}, { locale });
	return m.download_action({}, { locale });
}
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={canonical} />
	<link rel="alternate" hreflang="en" href={canonicalUrl(page.url.origin, "/download")} />
	<link rel="alternate" hreflang="zh-CN" href={canonicalUrl(page.url.origin, "/zh/download")} />
	<link rel="alternate" hreflang="x-default" href={canonicalUrl(page.url.origin, "/download")} />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Cohub" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={canonical} />
	<meta property="og:image" content={defaultOgImage(page.url.origin)} />
	<meta property="og:locale" content={zh ? "zh_CN" : "en_US"} />
	<meta property="og:locale:alternate" content={zh ? "en_US" : "zh_CN"} />
	<meta name="twitter:card" content="summary" />
	<meta name="twitter:title" content={title} />
	<meta name="twitter:description" content={description} />
	{@html `<script type="application/ld+json">${jsonLd.replace(/</g, "\\u003c")}</script>`}
</svelte:head>

<div class="page">
	<PublicHeader cta="open-app" />

	<main class="main">
		<section class="hero">
			<h1 class="headline">{m.download_headline({}, { locale })}</h1>
			<p class="lede">{m.download_lede({}, { locale })}</p>
		</section>

		<ul class="platforms">
			{#each DOWNLOAD_PLATFORMS as platform (platform)}
				{@const files = NATIVE_DOWNLOADS[platform]}
				<li class="platform" data-current={current === platform || undefined}>
					<div class="platform-head">
						<h2 class="platform-name">{NAMES[platform]}</h2>
						{#if current === platform}
							<span class="platform-current">{m.download_this_device({}, { locale })}</span>
						{/if}
					</div>
					<p class="platform-body">{copy[platform].body}</p>
					<div class="actions">
						{#each files as file, index (file.url)}
							<a href={file.url} rel="nofollow" class="action" data-primary={index === 0 || undefined}>
								<Download class="h-3.5 w-3.5" aria-hidden="true" />
								{fileLabel(file)}
							</a>
						{/each}
					</div>
					<p class="platform-meta">
						{copy[platform].meta}
						{#if platform === "android"}
							· <a href={GOOGLE_PLAY_URL} target="_blank" rel="noopener noreferrer" class="aside">{m.download_play({}, { locale })}</a>
						{/if}
					</p>
				</li>
			{/each}
		</ul>

		<section class="notes">
			<h2 class="notes-title">{m.download_first_open({}, { locale })}</h2>
			<ul class="notes-list">
				<li>{m.download_first_open_macos({}, { locale })}</li>
				<li>{m.download_first_open_windows({}, { locale })}</li>
				<li>{m.download_first_open_android({}, { locale })}</li>
			</ul>
			<p class="notes-foot">
				{m.download_cli_prefix({}, { locale })}<a href={zh ? "/zh/docs/developers/cli" : "/docs/developers/cli"} class="link">{m.download_cli_link({}, { locale })}</a>{m.download_cli_after({}, { locale })}
				<a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" class="link">{m.download_releases({}, { locale })}</a>
			</p>
		</section>
	</main>
</div>

<style>
	.page {
		min-height: 100vh;
		background: var(--bg-primary);
		color: var(--text-primary);
	}
	.main {
		width: 100%;
		max-width: 72rem;
		margin: 0 auto;
		padding: clamp(2rem, 5vw, 3.5rem) 1.25rem 5rem;
	}
	@media (min-width: 640px) {
		.main {
			padding-inline: 2rem;
		}
	}

	.hero {
		max-width: 44rem;
		margin-bottom: clamp(2rem, 4vw, 3rem);
	}
	.headline {
		font-size: clamp(32px, 5.5vw, 54px);
		font-weight: 600;
		line-height: 1;
		letter-spacing: -0.045em;
		text-wrap: balance;
	}
	.lede {
		max-width: 36rem;
		margin: 16px 0 0;
		font-size: clamp(14px, 1.4vw, 16px);
		line-height: 1.6;
		color: var(--text-tertiary);
		text-wrap: pretty;
	}

	.platforms {
		display: grid;
		gap: 12px;
		margin-bottom: clamp(3rem, 6vw, 4.5rem);
	}
	@media (min-width: 720px) {
		.platforms {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (min-width: 1080px) {
		.platforms {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	.platform {
		display: flex;
		flex-direction: column;
		padding: 20px;
		border: 1px solid var(--border-subtle);
		border-radius: 10px;
		transition: border-color 0.2s;
	}
	.platform[data-current] {
		border-color: var(--brand-border);
	}
	.platform-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 24px;
	}
	.platform-name {
		font-size: 15px;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.platform-current {
		font-size: 11.5px;
		font-weight: 500;
		color: var(--brand-muted-fg);
	}
	.platform-body {
		flex: 1;
		margin: 8px 0 18px;
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-tertiary);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}
	.action {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		font-size: 13px;
		font-weight: 500;
		color: var(--text-secondary);
		transition:
			background-color 0.15s,
			color 0.15s;
	}
	.action:hover {
		background: var(--bg-hover);
		color: var(--text-primary);
	}
	.platform[data-current] .action[data-primary] {
		border-color: transparent;
		background: var(--brand);
		color: var(--brand-contrast-fg);
	}
	.platform[data-current] .action[data-primary]:hover {
		background: var(--brand-hover);
	}
	.aside {
		color: inherit;
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: color-mix(in srgb, currentColor 35%, transparent);
	}
	.aside:hover {
		color: var(--text-primary);
	}
	.platform-meta {
		margin-top: 14px;
		font-size: 12px;
		color: var(--text-tertiary);
	}

	.notes {
		display: grid;
		gap: 12px 48px;
		padding-top: 24px;
		border-top: 1px solid var(--border-subtle);
	}
	@media (min-width: 800px) {
		.notes {
			grid-template-columns: 200px minmax(0, 1fr);
		}
	}
	.notes-title {
		font-size: 14px;
		font-weight: 600;
	}
	.notes-list {
		display: grid;
		gap: 6px;
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-secondary);
	}
	.notes-foot {
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-tertiary);
	}
	@media (min-width: 800px) {
		.notes-foot {
			grid-column: 2;
		}
	}
	.link {
		color: var(--text-secondary);
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: color-mix(in srgb, currentColor 35%, transparent);
	}
	.link:hover {
		color: var(--text-primary);
	}
	.notes-foot .link:last-child {
		margin-left: 0.75em;
	}
</style>
