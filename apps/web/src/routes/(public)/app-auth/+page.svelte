<script lang="ts">
import {
	APP_BROWSER_SECRET_PATTERN,
	APP_BROWSER_SESSION_PATH,
	appReturnPath,
	isUuidOrShortUuid,
} from "@cohub/protocol";
import {
	type AppPublicOwnerRecord,
	type AppRecord,
	readAppCheckoutState,
} from "@neta-art/cohub";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-svelte";
import { onDestroy, onMount } from "svelte";
import { getAuthToken, signInWithRedirectPath } from "#lib/auth.ts";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import AppAuthorizeDialog from "#lib/features/app/AppAuthorizeDialog.svelte";
import { isLegacyAppOriginAllowed } from "#lib/features/app/app-origin-allowlist.ts";
import { createAppBridgeHost } from "#lib/features/app/bridge-host.svelte.ts";
import { standaloneAppHostTemplate } from "#lib/features/app/standalone-app-host.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { PUBLIC_API_ORIGIN } from "$app/env/public";
import { page } from "$app/state";

type BrokerState = "loading" | "need-login" | "confirm" | "ready" | "error";

type AppDetail = {
	app: Pick<AppRecord, "id" | "spaceId" | "userUuid" | "slug" | "appScopes">;
	owner: AppPublicOwnerRecord;
	spaceName: string | null;
};

const params = $derived(page.url.searchParams);
const appId = $derived(params.get("app") ?? "");
const openerOrigin = $derived(params.get("origin") ?? "");
const redirect = $derived(params.get("mode") === "redirect");
const challenge = $derived(params.get("challenge") ?? "");
const returnPath = $derived(
	appReturnPath(params.get("returnTo") ?? "/", openerOrigin),
);

let phase = $state<BrokerState>("loading");
let errorMessage = $state("");

let locale: Locale = $derived(getLocale());
let appDetail = $state<AppDetail | null>(null);
let host = $state<ReturnType<typeof createAppBridgeHost> | null>(null);
let originAccepted = $state(false);
const accountName = $derived(
	authStore.profile?.displayName ||
		authStore.profile?.username ||
		authStore.email ||
		authStore.userUuid ||
		"",
);
let continuing = $state(false);

// The validated origin of the opener window, confirmed from the actual
// MessageEvent (not just the URL param). Used as targetOrigin for replies.
let validatedOpenerOrigin = $state<string | null>(null);

function fail(msg: string) {
	phase = "error";
	errorMessage = msg;
}

async function loadAppDetail(token: string): Promise<AppDetail | null> {
	const response = await fetch(
		`${PUBLIC_API_ORIGIN ?? ""}/api/apps/${encodeURIComponent(appId)}/public`,
		{ headers: { Authorization: `Bearer ${token}` } },
	);
	if (!response.ok) return null;
	const json = (await response.json()) as Partial<AppDetail> & {
		space?: { name?: unknown } | null;
	};
	if (!json.app || !json.owner) return null;
	const spaceName =
		typeof json.space?.name === "string" ? json.space.name : null;
	return { app: json.app, owner: json.owner, spaceName };
}

/**
 * Who owns the opener origin: an App id, `unbound`, `bound` (to an App that
 * cannot be served now) or `error` when the lookup failed.
 */
async function resolveOriginOwner(): Promise<string> {
	const response = await fetch(
		`${PUBLIC_API_ORIGIN ?? ""}/api/apps/by-origin?fresh=1&origin=${encodeURIComponent(openerOrigin)}`,
		{ headers: { Accept: "application/json" } },
	).catch(() => null);
	const json = (await response?.json().catch(() => null)) as
		| (Partial<AppDetail> & { code?: unknown })
		| null;
	if (response?.status === 404)
		return json?.code === "app_origin_not_found" ? "unbound" : "bound";
	if (!response?.ok || typeof json?.app?.id !== "string") return "error";
	return json.app.id;
}

async function init() {
	if (!isUuidOrShortUuid(appId)) {
		fail(m.app_auth_invalid_entry({}, { locale }));
		return;
	}
	if (
		typeof window === "undefined" ||
		(!redirect && !window.opener) ||
		// A framed page could trick the viewer into confirming a sign-in.
		(redirect &&
			(window.top !== window.self ||
				!returnPath ||
				!APP_BROWSER_SECRET_PATTERN.test(challenge)))
	) {
		fail(m.app_auth_invalid_entry({}, { locale }));
		return;
	}

	// New standalone Apps use the authoritative Origin → App resolver. Keep the
	// old host allowlist only for existing explicitly configured broker clients.
	if (!openerOrigin) {
		fail(m.app_auth_origin_denied({}, { locale }));
		return;
	}
	// An origin bound to an App (standalone or custom domain) may only act as
	// that App, even when a legacy suffix would also allow it.
	const originOwner = await resolveOriginOwner();
	if (originOwner === "error") {
		fail(m.app_auth_unavailable({}, { locale }));
		return;
	}
	originAccepted =
		originOwner === appId ||
		(!redirect &&
			originOwner === "unbound" &&
			isLegacyAppOriginAllowed(openerOrigin, standaloneAppHostTemplate));
	if (!originAccepted) {
		fail(m.app_auth_origin_denied({}, { locale }));
		return;
	}
	if (
		redirect &&
		(
			performance.getEntriesByType("navigation")[0] as
				| PerformanceNavigationTiming
				| undefined
		)?.type === "back_forward"
	) {
		cancelLogin();
		return;
	}
	const token = await getAuthToken().catch(() => undefined);
	if (token === undefined) return fail(m.app_auth_unavailable({}, { locale }));
	if (!token) {
		phase = "need-login";
		if (!redirect)
			window.opener?.postMessage(
				{ type: "cohub.app.broker.progress", phase: "login" },
				openerOrigin,
			);
		// Only one automatic redirect per attempt; keep the sign-in action
		// available when an OAuth callback cannot establish a session.
		try {
			const key = `cohub:broker-login:${appId}${redirect ? ":redirect" : ""}`;
			const previous = Number(sessionStorage.getItem(key) ?? 0);
			if (Date.now() - previous > 600_000) {
				sessionStorage.setItem(key, String(Date.now()));
				await handleLogin();
			}
		} catch {
			/* The explicit sign-in action remains available. */
		}
		return;
	}

	if (redirect) {
		await authStore.ensureLoaded(true);
		if (!authStore.userUuid)
			return fail(m.app_auth_unavailable({}, { locale }));
		phase = "confirm";
		return;
	}

	await authStore.ensureLoaded();
	const brokerViewerUuid = authStore.userUuid;

	// Managed origins were validated before login; load the full broker detail
	// only after the viewer session is available.
	const detail = await loadAppDetail(token);
	if (!detail) {
		fail(m.app_auth_unavailable({}, { locale }));
		return;
	}
	appDetail = detail;

	// 4. Set up the bridge host with a reply that posts back to the opener.
	validatedOpenerOrigin = openerOrigin;
	host = createAppBridgeHost({
		app: { ...detail.app, spaceName: detail.spaceName },
		authorizationContext: { surface: "broker" },
		reply: (requestId, payload) => {
			window.opener?.postMessage(
				{ requestId, ...payload },
				validatedOpenerOrigin ?? openerOrigin,
			);
			// One-shot: close the popup shortly after replying (§7.2), unless
			// the broker is about to navigate to a checkout URL.
			const checkout = (
				payload as {
					checkout?: { checkoutUsable?: unknown; checkoutUrl?: unknown };
				}
			).checkout;
			const willNavigate =
				Boolean(checkout) &&
				checkout?.checkoutUsable === true &&
				typeof checkout?.checkoutUrl === "string";
			if (!willNavigate) {
				setTimeout(() => window.close(), 200);
			}
		},
		getCheckoutState: () => readAppCheckoutState(page.url),
	});

	phase = "ready";

	// 5. Ready handshake: tell the opener we're ready to receive the request.
	window.opener.postMessage(
		{
			type: "cohub.app.broker.ready",
			authorizationVersion: 2,
			viewer: brokerViewerUuid ? { userUuid: brokerViewerUuid } : null,
		},
		validatedOpenerOrigin ?? openerOrigin,
	);
	// Older published Work SDKs wait for the pre-rename handshake name.
	window.opener.postMessage(
		{ type: "cohub.work.broker.ready" },
		validatedOpenerOrigin ?? openerOrigin,
	);
}

function onMessage(event: MessageEvent) {
	if (!window.opener || event.source !== window.opener) return;
	// The query origin, authoritative binding, and real sender must all agree.
	if (!originAccepted || event.origin !== openerOrigin) return;
	// Use the verified origin for replies.
	validatedOpenerOrigin = event.origin;
	if (!host) return;
	void host.handleMessage(event);
}

async function handleLogin() {
	await signInWithRedirectPath(
		location.pathname + location.search + location.hash,
	);
}

async function continueSignIn() {
	if (!returnPath || continuing) return;
	continuing = true;
	const token = await getAuthToken().catch(() => null);
	const response = await fetch(
		`${PUBLIC_API_ORIGIN ?? ""}/api/apps/${encodeURIComponent(appId)}/browser-session/code`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				origin: openerOrigin,
				challenge,
				returnTo: returnPath,
				userUuid: authStore.userUuid,
			}),
		},
	).catch(() => null);
	if (response?.status === 409) {
		// Another tab switched accounts; show the current one before continuing.
		await authStore.ensureLoaded(true);
		continuing = false;
		return;
	}
	if (!response?.ok) {
		continuing = false;
		return fail(m.app_auth_unavailable({}, { locale }));
	}
	const { code } = (await response.json()) as { code: string };
	const callback = new URL(
		APP_BROWSER_SESSION_PATH + "/callback",
		openerOrigin,
	);
	callback.search = new URLSearchParams({
		app: appId,
		code,
		challenge,
		returnTo: returnPath,
	}).toString();
	window.location.replace(callback.href);
}

function cancelLogin() {
	if (redirect && originAccepted && returnPath)
		window.location.replace(new URL(returnPath, openerOrigin).href);
	else if (!redirect) window.close();
}

function onPageShow(event: PageTransitionEvent) {
	if (event.persisted && originAccepted && phase === "need-login")
		cancelLogin();
}

onMount(() => {
	void init().catch((error) => {
		fail(
			error instanceof Error
				? error.message
				: m.app_auth_unavailable({}, { locale }),
		);
	});
	window.addEventListener("message", onMessage);
	window.addEventListener("pageshow", onPageShow);
});

onDestroy(() => {
	window.removeEventListener("message", onMessage);
	window.removeEventListener("pageshow", onPageShow);
});
</script>

<svelte:head>
	<title>{m.app_auth_seo_title({}, { locale })}</title>
</svelte:head>

<div class="broker-page">
	{#if phase === "loading"}
		<div class="broker-center">
			<Loader2 class="h-5 w-5 animate-spin text-text-tertiary" />
			<p class="broker-status">{m.app_auth_preparing({}, { locale })}</p>
		</div>
	{:else if phase === "need-login"}
		<div class="broker-center">
			<div class="broker-login-icon"><ShieldCheck class="h-5 w-5" /></div>
			<p class="broker-login-title">{m.app_auth_sign_in({}, { locale })}</p>
			<p class="broker-login-copy">{m.app_auth_continue({}, { locale })}</p>
			<button type="button" class="broker-login-btn" onclick={handleLogin}>
				{m.app_auth_sign_in({}, { locale })}
			</button>
			<button type="button" class="secondary-key min-h-9 px-3 text-[13px]" onclick={cancelLogin}>{m.common_cancel({}, { locale })}</button>
		</div>
	{:else if phase === "confirm"}
		<div class="broker-center">
			<UserAvatar
				name={accountName}
				avatarUrl={authStore.profile?.avatarUrl}
				size="lg"
			/>
			<p class="broker-login-title">
				{m.app_auth_storefront_title({ site: new URL(openerOrigin).host }, { locale })}
			</p>
			<p class="broker-login-copy">
				{m.app_auth_storefront_account({ name: accountName }, { locale })}
			</p>
			<button type="button" class="broker-login-btn" disabled={continuing} onclick={continueSignIn}>
				{m.app_auth_storefront_continue({}, { locale })}
			</button>
			<button type="button" class="secondary-key min-h-9 px-3 text-[13px]" disabled={continuing} onclick={cancelLogin}>{m.common_cancel({}, { locale })}</button>
		</div>
	{:else if phase === "error"}
		<div class="broker-center">
			<AlertTriangle class="h-5 w-5 text-error-soft" />
			<p class="broker-error-msg">{errorMessage}</p>
			{#if redirect && originAccepted && returnPath}
				<button type="button" class="secondary-key min-h-9 px-3 text-[13px]" onclick={cancelLogin}>{m.common_cancel({}, { locale })}</button>
			{:else}
				<p class="broker-error-hint">{m.app_auth_close({}, { locale })}</p>
			{/if}
		</div>
	{/if}

	{#if host && appDetail}
		{@const h = host}
		{@const detail = appDetail}

		<AppAuthorizeDialog
			open={h.authOpen && !!h.pendingAuth}
			pending={h.pendingAuth}
			error={h.authError}
			saving={h.authSaving}
			appName={detail.app.slug}
			authorName={detail.owner.displayName}
			selectedSpaceId={h.selectedSpaceId}
			canChangeSpace={h.canChangeSpace}
			onSelectSpace={h.setSelectedSpace}
			onConfirm={(spaceId) => void h.confirmAuth(spaceId)}
			onCancel={h.cancelAuth}
		/>
	{/if}
</div>

<style>
	.broker-page {
		min-height: 100dvh;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 2rem;
	}

	.broker-center {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		text-align: center;
		max-width: 360px;
	}

	.broker-status {
		font-size: 13px;
		color: var(--text-tertiary);
	}

	.broker-login-icon {
		display: inline-flex;
		width: 40px;
		height: 40px;
		align-items: center;
		justify-content: center;
		border-radius: 10px;
		background: var(--brand-muted);
		color: var(--brand-muted-fg);
		border: 1px solid var(--brand-border);
	}

	.broker-login-title {
		font-size: 15px;
		font-weight: 650;
		color: var(--text-primary);
	}

	.broker-login-copy {
		font-size: 13px;
		color: var(--text-secondary);
		line-height: 1.5;
	}

	.broker-login-btn {
		display: inline-flex;
		height: 36px;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 8px;
		padding: 0 16px;
		font-size: 13px;
		font-weight: 650;
		border: 1px solid var(--brand);
		background: var(--brand);
		color: var(--brand-contrast-fg);
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.broker-login-btn:hover {
		background: var(--brand-hover);
		border-color: var(--brand-hover);
	}

	.broker-error-msg {
		font-size: 13px;
		font-weight: 500;
		color: var(--text-primary);
		line-height: 1.5;
		word-break: break-word;
	}

	.broker-error-hint {
		font-size: 12px;
		color: var(--text-tertiary);
	}
</style>
