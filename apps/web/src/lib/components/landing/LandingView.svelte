<script lang="ts">
import { ArrowRight, Star } from "lucide-svelte";
import { onMount } from "svelte";
import { resolveAppHomeRoute } from "#lib/app-entry.ts";
import {
	hasLocalSessionHint,
	hasRecoverableAuthSession,
	signInWithRedirectPath,
} from "#lib/auth.ts";
import LandingMedia from "#lib/components/landing/LandingMedia.svelte";
import LandingProof from "#lib/components/landing/LandingProof.svelte";
import LandingSandboxSpec from "#lib/components/landing/LandingSandboxSpec.svelte";
import LandingSection from "#lib/components/landing/LandingSection.svelte";
import LandingTerminal from "#lib/components/landing/LandingTerminal.svelte";
import { landingMediaUrl } from "#lib/components/landing/media.ts";
import PublicHeader from "#lib/components/PublicHeader.svelte";
import {
	hostOwnsCredentials,
	isHosted,
	markHostReady,
	readyHost,
} from "#lib/host-bridge.ts";
import {
	type PublicLocale,
	resolvePublicLocale,
} from "#lib/i18n/public-locale.ts";
import { downloadPath } from "#lib/native-downloads.ts";
import { m } from "#lib/paraglide/messages.js";
import { CLI_NPM_URL, REPO_URL, repoFileUrl } from "#lib/project.ts";
import { appJsonLd, canonicalUrl as buildCanonical } from "#lib/seo.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { pinTheme } from "#lib/theme.svelte.ts";
import { browser } from "$app/env";
import { goto } from "$app/navigation";
import { page } from "$app/state";

// Marketing home renders light regardless of the visitor's app theme, so every
// product capture can be shot once. app.html sets this before first paint too.
const releaseTheme = browser && !isHosted() ? pinTheme("light") : null;

/**
 * SSR always emits marketing HTML (SEO / no-JS).
 * Client: FOUC script may set data-home-redirect; we adopt that for UI state
 * without changing SSR markup structure (overlay + visibility, not if/else).
 */
function initialRedirectIntent(): boolean {
	if (!browser) return false;
	if (document.documentElement.getAttribute("data-home-redirect") === "1") {
		return true;
	}
	return hasLocalSessionHint();
}

let redirecting = $state(initialRedirectIntent());

const locale = $derived<PublicLocale>(resolvePublicLocale(page.url.pathname));
const zh = $derived(locale === "zh-CN");
const canonicalPath = $derived(zh ? "/zh" : "/");
const canonical = $derived(buildCanonical(page.url.origin, canonicalPath));
const seoTitle = $derived(m.landing_seo_title({}, { locale }));
const seoDescription = $derived(m.landing_seo_description({}, { locale }));
const jsonLd = $derived(
	appJsonLd({
		origin: page.url.origin,
		description: seoDescription,
		locale: zh ? "zh" : "en",
		withSite: true,
		sameAs: [REPO_URL],
	}),
);
const platforms = $derived([
	{
		name: m.landing_platform_web({}, { locale }),
		body: m.landing_platform_web_body({}, { locale }),
	},
	{
		name: m.landing_platform_desktop({}, { locale }),
		body: m.landing_platform_desktop_body({}, { locale }),
	},
	{
		name: m.landing_platform_android({}, { locale }),
		body: m.landing_platform_android_body({}, { locale }),
	},
	{
		name: m.landing_platform_cli({}, { locale }),
		body: m.landing_platform_cli_body({}, { locale }),
	},
]);

function clearHomeRedirectAttr() {
	if (!browser) return;
	document.documentElement.removeAttribute("data-home-redirect");
	markHostReady();
}

async function handlePrimaryCta() {
	try {
		await authStore.ensureLoaded(true);
		if (authStore.isAuthenticated) {
			redirecting = true;
			if (browser)
				document.documentElement.setAttribute("data-home-redirect", "1");
			await goto(await resolveAppHomeRoute());
			return;
		}
		// After login, / resolves default (and ensures Home if needed).
		await signInWithRedirectPath("/");
	} catch (error) {
		redirecting = false;
		clearHomeRedirectAttr();
		console.error("[home] Failed to start Cohub:", error);
	}
}

onMount(() => {
	void (async () => {
		// A native host signs in outside the page, so it leaves no local hint.
		const maybeSession =
			redirecting ||
			hasLocalSessionHint() ||
			(Boolean(await readyHost()) &&
				hostOwnsCredentials() &&
				(await hasRecoverableAuthSession()));
		if (!maybeSession) {
			clearHomeRedirectAttr();
			// Warm auth so Start is snappy; don't block marketing paint.
			void authStore.ensureLoaded(true);
			return;
		}

		redirecting = true;
		document.documentElement.setAttribute("data-home-redirect", "1");
		try {
			await authStore.ensureLoaded(true);
			if (!authStore.isAuthenticated) {
				redirecting = false;
				clearHomeRedirectAttr();
				return;
			}
			await goto(await resolveAppHomeRoute());
		} catch (error) {
			console.warn("[home] Session redirect failed:", error);
			redirecting = false;
			clearHomeRedirectAttr();
		}
	})();

	return () => {
		document.documentElement.removeAttribute("data-home-redirect");
		releaseTheme?.();
	};
});

/**
 * Verbatim CLI output from a Space driven from a terminal: a prompt goes out,
 * the agent edits a file, and that file is published as a new app version.
 * Ids, sizes, and timestamps are exactly what the CLI printed — including the
 * full turn id, which wraps here the same way it wraps in a narrow terminal.
 */
const cliLines = [
	{
		kind: "out" as const,
		text: "export COHUB_SPACE_ID=39b1a22b-a635-4ef4-8a60-8106de0c5404",
		dim: true,
	},
	{ kind: "gap" as const },
	{
		kind: "command" as const,
		text: "cohub prompt",
		arg: '"Add a shooting star to demo/index.html"',
	},
	{
		kind: "ok" as const,
		text: "Prompt sent",
		detail: " — turnId: 63d24a41-9f95-4d30-810b-892270bab2c0",
	},
	{ kind: "gap" as const },
	{ kind: "command" as const, text: "cohub spaces files ls demo" },
	{
		kind: "out" as const,
		text: "Name         │ Type   │ Size   │ Modified",
		dim: true,
	},
	{
		kind: "out" as const,
		text: "index.html   │ file   │ 6666   │ 2026-08-12T17:37:10.462Z",
	},
	{ kind: "gap" as const },
	{
		kind: "command" as const,
		text: "cohub apps publish starfield",
		flags: "--file demo/index.html --visibility public",
	},
	{ kind: "ok" as const, text: "App version updated: v2" },
	{ kind: "gap" as const },
	{ kind: "command" as const, text: "cohub runtime status" },
	{ kind: "out" as const, text: "provider: cloud", dim: true },
	{ kind: "out" as const, text: "status:   running", dim: true },
	{ kind: "gap" as const },
];
</script>

<svelte:head>
	<title>{seoTitle}</title>
	<meta name="description" content={seoDescription} />
	<link rel="canonical" href={canonical} />
	<link rel="alternate" hreflang="en" href={buildCanonical(page.url.origin, "/")} />
	<link rel="alternate" hreflang="zh-CN" href={buildCanonical(page.url.origin, "/zh")} />
	<link rel="alternate" hreflang="x-default" href={buildCanonical(page.url.origin, "/")} />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Cohub" />
	<meta property="og:title" content={seoTitle} />
	<meta property="og:description" content={m.landing_og_description({}, { locale })} />
	<meta property="og:url" content={canonical} />
	<meta property="og:locale" content={zh ? "zh_CN" : "en_US"} />
	<meta property="og:locale:alternate" content={zh ? "en_US" : "zh_CN"} />
	<meta property="og:image" content={landingMediaUrl("hero", "webp")} />
	<meta property="og:image:width" content="3022" />
	<meta property="og:image:height" content="1722" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={seoTitle} />
	<meta name="twitter:description" content={m.landing_og_description({}, { locale })} />
	<meta name="twitter:image" content={landingMediaUrl("hero", "webp")} />
	{@html `<script type="application/ld+json">${jsonLd.replace(/</g, "\\u003c")}</script>`}
</svelte:head>

<div class="relative min-h-screen">
	<!-- Always in DOM for crawlers; FOUC + redirecting hide for returning users. -->
	<div
		class="home-marketing flex min-h-0 flex-1 flex-col overflow-y-auto bg-bg-primary {redirecting
			? 'invisible pointer-events-none'
			: ''}"
		aria-hidden={redirecting ? "true" : undefined}
	>
		<PublicHeader cta="start" onStart={handlePrimaryCta} />

		<main class="relative flex-1">
			<!-- 1 · Hero -->
			<section class="hero">
				<div class="mx-auto w-full max-w-6xl px-5 sm:px-8">
					<div class="mx-auto max-w-4xl text-center">
						<h1 class="hero-title">
							{m.landing_hero_title_1({}, { locale })}
							<span class="accent">{m.landing_hero_title_accent({}, { locale })}</span> {m.landing_hero_title_2({}, { locale })}
						</h1>
						<p class="hero-lede">
							{m.landing_hero_lede({}, { locale })}
						</p>
						<div class="hero-actions">
							<button type="button" onclick={handlePrimaryCta} class="cta cta-primary group">
								{m.landing_cta_start({}, { locale })}
								<ArrowRight class="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
							</button>
							<a
								href={REPO_URL}
								target="_blank"
								rel="noopener noreferrer"
								class="cta cta-secondary"
							>
								<Star class="h-4 w-4" />
								{m.landing_cta_github({}, { locale })}
							</a>
						</div>
					</div>

					<div class="hero-media">
						<LandingMedia
							src="hero"
							alt={m.landing_hero_media_alt({}, { locale })}
							label={m.landing_hero_media_label({}, { locale })}
							ratio="3022 / 1722"
							priority
						/>
					</div>
				</div>
			</section>

			<!-- 2 · Proof -->
			<div class="mx-auto w-full max-w-6xl px-5 sm:px-8">
				<LandingProof {locale} />
			</div>

			<!-- 3 · Same room — the differentiator, straight after the proof strip.
			     Text-only by design until a proper multiplayer capture exists; the
			     centred pose echoes hero/closing so the whitespace reads as rhythm,
			     not as a missing image. -->
			<LandingSection
				eyebrow={m.landing_section_sameroom_eyebrow({}, { locale })}
				title={m.landing_section_sameroom_title({}, { locale })}
				lede={m.landing_section_sameroom_lede({}, { locale })}
				centered
				divided
			>
				{#snippet ledeSuffix()}{m.landing_section_sameroom_lede_suffix_prefix({}, { locale })}<a
						href={zh
							? "/zh/use-cases/multiplayer-ai-chat"
							: "/use-cases/multiplayer-ai-chat"}
						rel="external"
						class="lede-link"
						>{m.landing_section_sameroom_lede_suffix_link({}, { locale })}</a
					>{m.landing_section_sameroom_lede_suffix_after({}, { locale })}{/snippet}
			</LandingSection>

			<!-- 4 · Live Works — the strongest outcome: a real URL that feeds back.
			     Text-only like Same room; the centred pose keeps the run of
			     statements between the hero and Context readable as one voice. -->
			<LandingSection
				eyebrow={m.landing_section_liveapps_eyebrow({}, { locale })}
				title={m.landing_section_liveapps_title({}, { locale })}
				lede={m.landing_section_liveapps_lede({}, { locale })}
				centered
				divided
			>
				{#snippet ledeSuffix()}{m.landing_section_liveapps_lede_suffix_prefix({}, { locale })}<a
						href={zh
							? "/zh/use-cases/publish-app-from-ai-sandbox"
							: "/use-cases/publish-app-from-ai-sandbox"}
						rel="external"
						class="lede-link"
						>{m.landing_section_liveapps_lede_suffix_link({}, { locale })}</a
					>{m.landing_section_liveapps_lede_suffix_after({}, { locale })}{/snippet}
			</LandingSection>

			<!-- 5 · Everywhere — the phone capture beside a real terminal session -->
			<LandingSection
				eyebrow={m.landing_section_everywhere_eyebrow({}, { locale })}
				title={m.landing_section_everywhere_title({}, { locale })}
				lede={m.landing_section_everywhere_lede({}, { locale })}
				divided
			>
				<div class="surfaces">
					<!-- The capture is a 390x844 viewport; anything else crops the phone. -->
					<LandingMedia
						src="mobile"
						alt={m.landing_section_everywhere_media_alt({}, { locale })}
						label={m.landing_section_everywhere_media_label({}, { locale })}
						ratio="390 / 844"
					/>
					<!-- Rendered as text, not a capture: real output stays sharp at any
					     width and reflows instead of shrinking. -->
					<div class="surface-terminal">
						<LandingTerminal title="cohub — night-sea" lines={cliLines} />
					</div>
				</div>
				<ul class="platforms">
					{#each platforms as platform (platform.name)}
						<li>
							<p class="platform-name">{platform.name}</p>
							<p class="platform-body">{platform.body}</p>
						</li>
					{/each}
				</ul>
				<a href={downloadPath(zh)} class="platforms-link">
					{m.landing_platform_download({}, { locale })}
					<ArrowRight class="h-3.5 w-3.5" />
				</a>
			</LandingSection>

			<!-- 6 · Any medium — centred like Same room; the only claim this section
			     needs is that generation lives in the conversation itself. -->
			<LandingSection
				eyebrow={m.landing_section_anymedium_eyebrow({}, { locale })}
				title={m.landing_section_anymedium_title({}, { locale })}
				lede={m.landing_section_anymedium_lede({}, { locale })}
				centered
				divided
			/>

			<!-- 7 · Context network — reversed split, so it reads differently again -->
			<LandingSection
				eyebrow={m.landing_section_context_eyebrow({}, { locale })}
				title={m.landing_section_context_title({}, { locale })}
				lede={m.landing_section_context_lede({}, { locale })}
				divided
				split
				reverse
			>
				<LandingMedia
					src="context"
					alt={m.landing_section_context_media_alt({}, { locale })}
					label={m.landing_section_context_media_label({}, { locale })}
					ratio="1290 / 801"
				/>
			</LandingSection>

			<!-- 8 · Sandbox — text-only; density drops on the way into the CTA -->
			<LandingSection
				eyebrow={m.landing_section_sandbox_eyebrow({}, { locale })}
				title={m.landing_section_sandbox_title({}, { locale })}
				lede={m.landing_section_sandbox_lede({}, { locale })}
				divided
			>
				{#snippet ledeSuffix()}{m.landing_section_sandbox_own_prefix({}, { locale })}<a
						href={downloadPath(zh)}
						class="lede-link"
						>{m.landing_section_sandbox_own_link({}, { locale })}</a
					>{m.landing_section_sandbox_own_after({}, { locale })}{/snippet}
				<LandingSandboxSpec {locale} />
			</LandingSection>

			<!-- 9 · Closing CTA -->
			<section class="closing">
				<div class="mx-auto w-full max-w-6xl px-5 sm:px-8">
					<div class="cta-card">
						<h2 class="cta-title">{m.landing_closing_title({}, { locale })}</h2>
						<p class="cta-lede">
							{m.landing_closing_lede_prefix({}, { locale })}<a
								href={zh
									? "/zh/guides/self-host-cohub"
									: "/guides/self-host-cohub"}
								rel="external"
								class="cta-lede-link"
								>{m.landing_closing_lede_link({}, { locale })}</a
							>{m.landing_closing_lede_suffix({}, { locale })}
						</p>
						<div class="hero-actions justify-center">
							<button type="button" onclick={handlePrimaryCta} class="cta cta-invert group">
								{m.landing_cta_start({}, { locale })}
								<ArrowRight class="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
							</button>
						</div>
					</div>
				</div>
			</section>
		</main>

		<footer class="border-t border-border-subtle">
			<div class="mx-auto w-full max-w-6xl px-5 py-14 sm:px-8">
				<div class="flex flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">
					<div class="max-w-xs">
						<a href={zh ? "/zh" : "/"} class="inline-flex items-center gap-2.5" aria-label={m.head_home_aria({}, { locale })}>
							<div
								class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-[14px] font-semibold text-brand-contrast-fg"
							>
								C
							</div>
							<span class="text-[15px] font-semibold tracking-tight text-text-primary">Cohub</span>
						</a>
						<p class="mt-4 text-[13px] leading-6 text-text-tertiary">
							{m.landing_footer_tagline({}, { locale })}
						</p>
					</div>

					<div class="grid grid-cols-2 gap-10 sm:grid-cols-3 sm:gap-16">
						<div>
							<div class="footer-heading">{m.landing_footer_product({}, { locale })}</div>
							<ul class="footer-list">
								<li><a href={zh ? "/zh/docs" : "/docs"} class="footer-link">{m.landing_footer_docs({}, { locale })}</a></li>
								<li><a href={zh ? "/zh/pricing" : "/pricing"} class="footer-link">{m.landing_footer_pricing({}, { locale })}</a></li>
								<li><a href={downloadPath(zh)} class="footer-link">{m.landing_footer_download({}, { locale })}</a></li>
								<li><a href={zh ? "/zh/use-cases" : "/use-cases"} rel="external" class="footer-link">{m.landing_footer_use_cases({}, { locale })}</a></li>
								<li><a href={zh ? "/zh/compare" : "/compare"} rel="external" class="footer-link">{m.landing_footer_compare({}, { locale })}</a></li>
								<li><a href="/changelog" class="footer-link">{m.landing_footer_changelog({}, { locale })}</a></li>
								<li><a href="/trending" class="footer-link">{m.landing_footer_trending({}, { locale })}</a></li>
							</ul>
						</div>

						<div>
							<div class="footer-heading">{m.landing_footer_open_source({}, { locale })}</div>
							<ul class="footer-list">
								<li>
									<a
										href={REPO_URL}
										target="_blank"
										rel="noopener noreferrer"
										class="footer-link">{m.landing_footer_github({}, { locale })}</a
									>
								</li>
								<li>
									<a
										href={CLI_NPM_URL}
										target="_blank"
										rel="noopener noreferrer"
										class="footer-link">{m.landing_footer_cli_npm({}, { locale })}</a
									>
								</li>
								<li><a href={zh ? "/zh/docs/developers/cli" : "/docs/developers/cli"} class="footer-link">{m.landing_footer_cli_docs({}, { locale })}</a></li>
								<li>
									<a
										href={repoFileUrl("docs/self-hosting.md")}
										target="_blank"
										rel="noopener noreferrer"
										class="footer-link">{m.landing_footer_self_hosting({}, { locale })}</a
									>
								</li>
							</ul>
						</div>

						<div>
							<div class="footer-heading">{m.landing_footer_connect({}, { locale })}</div>
							<ul class="footer-list">
								<li>
									<a
										href="https://cohub.live/tzwm/cohub"
										class="footer-link">{m.landing_footer_built_open({}, { locale })}</a
									>
								</li>
								<li>
									<a
										href="https://x.com/NetaArt_AI"
										target="_blank"
										rel="noopener noreferrer"
										class="footer-link">{m.landing_footer_x({}, { locale })}</a
									>
								</li>
								<li><a href="mailto:dev@talesof.ai" class="footer-link">dev@talesof.ai</a></li>
							</ul>
						</div>
					</div>
				</div>

				<div
					class="mt-12 flex flex-col items-start justify-between gap-3 border-t border-border-subtle pt-6 text-[12px] text-text-tertiary sm:flex-row sm:items-center"
				>
					<span>Copyright 2026 Viscept Limited</span>
					<div class="flex items-center gap-4">
						<a href={zh ? "/zh/legal/terms-of-service" : "/legal/terms-of-service"} rel="external" class="footer-link">{m.landing_footer_terms({}, { locale })}</a>
						<a href={zh ? "/zh/legal/privacy-policy" : "/legal/privacy-policy"} rel="external" class="footer-link">{m.landing_footer_privacy({}, { locale })}</a>
						<span>Apache License 2.0</span>
					</div>
				</div>
			</div>
		</footer>
	</div>

	<!--
	  Always mounted so FOUC (data-home-redirect) can show it before hydration.
	  No crawlable copy — spinner only. Hidden unless redirecting / FOUC attr.
	-->
	<div
		class="home-redirect-shell absolute inset-0 z-50 min-h-screen items-center justify-center bg-bg-primary {redirecting
			? 'flex'
			: 'hidden'}"
		role="status"
		aria-live="polite"
		aria-busy={redirecting ? "true" : undefined}
		aria-hidden={redirecting ? undefined : "true"}
	>
		<span
			class="h-5 w-5 animate-spin rounded-full border-2 border-border-subtle border-t-brand"
			aria-label={m.landing_loading({}, { locale })}
		></span>
	</div>
</div>

<style>
	/* Pre-hydration: app.html sets data-home-redirect when a session may exist. */
	:global(html[data-home-redirect="1"] .home-marketing) {
		visibility: hidden;
		pointer-events: none;
	}
	:global(html[data-home-redirect="1"] .home-redirect-shell) {
		display: flex !important;
	}

	.hero {
		padding-top: clamp(3.5rem, 7vw, 6rem);
		padding-bottom: clamp(2.5rem, 5vw, 4rem);
	}

	.hero-title {
		font-size: clamp(2.4rem, 6vw, 4.4rem);
		font-weight: 600;
		line-height: 1.03;
		letter-spacing: 0;
		color: var(--text-primary);
		text-wrap: balance;
	}

	/* Brand emphasis on the verbs — the part that separates Cohub from a chat UI. */
	.accent {
		color: var(--brand);
	}

	.hero-lede {
		margin: 1.5rem auto 0;
		max-width: 34rem;
		font-size: clamp(15px, 1.5vw, 17px);
		line-height: 1.7;
		color: var(--text-tertiary);
		text-wrap: pretty;
	}

	.hero-actions {
		margin-top: 2.25rem;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 0.75rem;
	}

	.cta {
		display: inline-flex;
		min-height: 44px;
		cursor: pointer;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		border-radius: 6px;
		padding: 0.75rem 1.35rem;
		font-size: 14px;
		font-weight: 500;
		transition:
			background-color 0.2s,
			border-color 0.2s,
			color 0.2s;
	}

	.cta-primary {
		background: var(--brand);
		color: var(--brand-contrast-fg);
	}
	.cta-primary:hover {
		background: var(--brand-hover);
	}

	.cta-secondary {
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
	}
	.cta-secondary:hover {
		border-color: var(--border-primary);
		color: var(--text-primary);
	}

	.cta-invert {
		background: var(--brand-contrast-fg);
		color: var(--brand);
	}
	.cta-invert:hover {
		filter: brightness(0.96);
	}

	.cta:focus-visible {
		outline: none;
		box-shadow:
			0 0 0 2px var(--bg-primary),
			0 0 0 4px var(--brand);
	}
	.cta-invert:focus-visible {
		box-shadow:
			0 0 0 2px var(--brand),
			0 0 0 4px var(--brand-contrast-fg);
	}

	.hero-media {
		margin-top: clamp(3rem, 6vw, 4.5rem);
	}

	.surfaces {
		display: grid;
		gap: 1.25rem;
		align-items: start;
	}

	@media (min-width: 720px) {
		/* The phone capture is tall and fixed-width by nature; the terminal is a
		   short block, so centre it against the phone rather than leaving it
		   stranded at the top of a much taller row. */
		.surfaces {
			grid-template-columns: 0.68fr 1.32fr;
			align-items: center;
		}
	}

	.platforms {
		display: grid;
		gap: 1.25rem 2rem;
		margin-top: clamp(2rem, 4vw, 2.75rem);
		padding-top: 1.5rem;
		border-top: 1px solid var(--border-subtle);
	}

	@media (min-width: 720px) {
		.platforms {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}

	.platform-name {
		font-size: 13.5px;
		font-weight: 600;
		color: var(--text-primary);
	}

	.platform-body {
		margin-top: 4px;
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-tertiary);
	}

	.platforms-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-top: 1.5rem;
		font-size: 13.5px;
		font-weight: 500;
		color: var(--text-secondary);
		transition: color 0.2s;
	}

	.platforms-link:hover {
		color: var(--text-primary);
	}

	.closing {
		padding-block: clamp(4rem, 8vw, 7rem);
	}

	.cta-card {
		position: relative;
		overflow: hidden;
		border-radius: 8px;
		background: var(--brand);
		padding: clamp(3rem, 6vw, 4.5rem) 1.5rem;
		text-align: center;
	}

	.cta-title {
		position: relative;
		font-size: clamp(1.8rem, 3.6vw, 2.7rem);
		font-weight: 600;
		letter-spacing: 0;
		color: var(--brand-contrast-fg);
		text-wrap: balance;
	}

	.cta-lede {
		position: relative;
		margin-top: 1rem;
		font-size: 16px;
		line-height: 1.7;
		color: color-mix(in srgb, var(--brand-contrast-fg) 88%, transparent);
	}

	.cta-lede-link {
		color: var(--brand-contrast-fg);
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: color-mix(
			in srgb,
			var(--brand-contrast-fg) 55%,
			transparent
		);
		transition: text-decoration-color 0.2s;
	}
	.cta-lede-link:hover {
		text-decoration-color: var(--brand-contrast-fg);
	}

	.footer-heading {
		font-size: 11px;
		font-weight: 500;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--text-placeholder);
	}

	.footer-list {
		margin-top: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
		font-size: 13px;
	}

	.footer-link {
		color: var(--text-secondary);
		transition: color 0.2s;
	}
	.footer-link:hover {
		color: var(--text-primary);
	}
</style>
