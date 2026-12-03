import {
	type ByokLogin,
	type ByokLoginInput,
	type ByokProvider,
	type ByokProvidersResponse,
	HttpError,
} from "@neta-art/cohub";
import * as account from "#lib/features/settings/account-data.ts";
import { sdk } from "#lib/sdk.ts";

const POLL_MS = 2_000;

const isPending = (login: ByokLogin) =>
	login.state === "starting" || login.state === "waiting";

function withProvider(
	data: ByokProvidersResponse,
	provider: ByokProvider,
): ByokProvidersResponse {
	const exists = data.providers.some((item) => item.name === provider.name);
	return {
		...data,
		providers: exists
			? data.providers.map((item) =>
					item.name === provider.name ? provider : item,
				)
			: [...data.providers, provider],
	};
}

/**
 * One sign-in at a time. A device-code sign-in keeps polling while the page is
 * closed; a sign-in link waits for the address the user pastes back.
 */
class ByokLoginFlow {
	/** The provider being signed in to, set from the moment a sign-in starts. */
	target = $state.raw<ByokLoginInput | null>(null);
	login = $state.raw<ByokLogin | null>(null);
	error = $state<string | null>(null);
	completing = $state(false);
	/** Why a pasted address was not accepted; the sign-in keeps waiting. */
	addressError = $state<string | null>(null);
	/** A Cancel the server didn't confirm; the sign-in stays and may still complete. */
	cancelError = $state<string | null>(null);
	#timer: ReturnType<typeof setTimeout> | null = null;

	async start(input: ByokLoginInput, fallbackError: string) {
		this.#stop();
		this.target = input;
		this.login = null;
		this.error = null;
		this.addressError = null;
		this.cancelError = null;
		try {
			const login = await sdk.byok.startLogin(input);
			if (this.target === input) this.#settle(login);
		} catch (error) {
			if (this.target !== input) return;
			this.target = null;
			this.error =
				error instanceof Error && error.message ? error.message : fallbackError;
		}
	}

	async complete(url: string, fallbackError: string) {
		const login = this.login;
		if (!login || this.completing) return;
		this.completing = true;
		this.addressError = null;
		try {
			const next = await sdk.byok.completeLogin(login.id, url);
			if (this.login?.id === login.id) this.#settle(next);
		} catch (error) {
			if (this.login?.id === login.id)
				this.addressError =
					error instanceof Error && error.message
						? error.message
						: fallbackError;
		} finally {
			this.completing = false;
		}
	}

	/** A sign-in that already got its credential is saving it; the server declines and it finishes. */
	async cancel(fallbackError: string) {
		const login = this.login;
		if (!login || !isPending(login)) return this.dismiss();
		this.cancelError = null;
		try {
			const next = await sdk.byok.cancelLogin(login.id);
			if (this.login?.id !== login.id) return;
			if (!next || next.state === "cancelled") this.dismiss();
			else this.#settle(next);
		} catch {
			// Unconfirmed: keep the sign-in on screen, since it may still complete.
			if (this.login?.id === login.id) this.cancelError = fallbackError;
		}
	}

	dismiss() {
		this.#stop();
		this.target = null;
		this.login = null;
		this.error = null;
		this.addressError = null;
		this.cancelError = null;
	}

	#settle(login: ByokLogin) {
		if (login.state === "completed") {
			const provider = login.provider;
			if (provider) account.byok.update((data) => withProvider(data, provider));
			void account.byok.load({ force: true });
			this.target = null;
			this.login = null;
			return;
		}
		this.login = login;
		if (isPending(login) && login.method === "device") this.#schedule(login.id);
	}

	#schedule(id: string) {
		this.#timer = setTimeout(async () => {
			this.#timer = null;
			if (this.login?.id !== id) return;
			try {
				const next = await sdk.byok.getLogin(id);
				if (this.login?.id === id) this.#settle(next);
			} catch (error) {
				const login = this.login;
				if (login?.id !== id) return;
				// A login the server forgot, or one past its window, won't come back; offer a retry.
				const gone = error instanceof HttpError && error.status === 404;
				if (gone || Date.now() > Date.parse(login.expiresAt))
					this.#settle({ ...login, state: "failed", error: null });
				else this.#schedule(id);
			}
		}, POLL_MS);
	}

	#stop() {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
	}
}

export const byokLogin = new ByokLoginFlow();
