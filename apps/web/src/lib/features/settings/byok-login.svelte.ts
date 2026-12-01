import type {
	ByokLogin,
	ByokLoginInput,
	ByokProvider,
	ByokProvidersResponse,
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

/** One device-code sign-in at a time; it keeps polling while the page is closed. */
class ByokLoginFlow {
	/** The provider being signed in to, set from the moment a sign-in starts. */
	target = $state.raw<ByokLoginInput | null>(null);
	login = $state.raw<ByokLogin | null>(null);
	starting = $state(false);
	error = $state<string | null>(null);
	#timer: ReturnType<typeof setTimeout> | null = null;

	async start(input: ByokLoginInput, fallbackError: string) {
		this.#stop();
		this.target = input;
		this.login = null;
		this.error = null;
		this.starting = true;
		try {
			const login = await sdk.byok.startLogin(input);
			if (this.target === input) this.#settle(login);
		} catch (error) {
			if (this.target !== input) return;
			this.target = null;
			this.error =
				error instanceof Error && error.message ? error.message : fallbackError;
		} finally {
			this.starting = false;
		}
	}

	async cancel() {
		const login = this.login;
		this.dismiss();
		if (login && isPending(login))
			await sdk.byok.cancelLogin(login.id).catch(() => undefined);
	}

	dismiss() {
		this.#stop();
		this.target = null;
		this.login = null;
		this.error = null;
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
		if (isPending(login)) this.#schedule(login.id);
	}

	#schedule(id: string) {
		this.#timer = setTimeout(async () => {
			this.#timer = null;
			if (this.login?.id !== id) return;
			try {
				const next = await sdk.byok.getLogin(id);
				if (this.login?.id === id) this.#settle(next);
			} catch {
				if (this.login?.id === id) this.#schedule(id);
			}
		}, POLL_MS);
	}

	#stop() {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
	}
}

export const byokLogin = new ByokLoginFlow();
