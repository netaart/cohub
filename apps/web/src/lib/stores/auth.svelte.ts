import type { IdTokenClaims } from "@logto/browser";
import {
	HttpError,
	type MeResponse,
	matchesUnauthorizedErrorToken,
	type UserProfile,
} from "@neta-art/cohub";
import {
	AuthUnavailableError,
	clearBrokenAuthSession,
	getAuthSessionSnapshot,
	getAuthToken,
	getCurrentIdTokenClaims,
	getHostSessionIdentity,
	hasRecoverableAuthSession,
	setSessionHint,
} from "#lib/auth.ts";
import { decideUnauthorizedRecovery } from "#lib/auth-unauthorized.ts";
import { sdk } from "#lib/sdk.ts";
import {
	clearCachedMeProfile,
	getCachedMeProfile,
	setCachedMeProfile,
} from "#lib/stores/me-profile-cache.ts";
import { renameSpaceOwner } from "#lib/stores/space-address.ts";
import { reachability } from "#lib/sync/reachability.ts";

type RestoredAuthSession = {
	isAuthenticated: boolean;
	claims: IdTokenClaims | null;
	userUuid: string | null;
	profile: UserProfile | null;
	email: string | null;
};

const unauthenticatedSession = (): RestoredAuthSession => ({
	isAuthenticated: false,
	claims: null,
	userUuid: null,
	profile: null,
	email: null,
});

const signedInSession = (
	claims: IdTokenClaims | null,
	me: Pick<MeResponse, "uuid" | "profile" | "email"> | null,
): RestoredAuthSession => ({
	isAuthenticated: true,
	claims,
	userUuid: me?.uuid ?? null,
	profile: me?.profile ?? null,
	email: me?.email ?? null,
});

const currentIdentity = async () => {
	const claims = await getCurrentIdTokenClaims();
	const subject =
		typeof claims?.sub === "string"
			? claims.sub
			: ((await getHostSessionIdentity())?.subject ?? null);
	return { claims, subject };
};

const isOtherAccount = (a: string | null, b: string | null) =>
	a !== null && b !== null && a !== b;

const startOver = () => {
	window.location.reload();
	return null;
};

const confirmSession = async (
	subject: string | null,
	isCurrent: () => boolean,
): Promise<RestoredAuthSession | null> => {
	const tokenStart = getAuthSessionSnapshot();
	let token: string | null;
	try {
		token = await getAuthToken();
	} catch (error) {
		if (error instanceof AuthUnavailableError) return null;
		throw error;
	}
	if (!isCurrent()) return null;
	if (!token) {
		const cleared = await clearBrokenAuthSession({
			expectedGeneration: tokenStart.generation,
			rejectedToken: tokenStart.token,
		});
		if (!cleared) return null;
		clearCachedMeProfile(subject);
		return unauthenticatedSession();
	}

	// Read after the token: a refresh may have brought the ID token.
	const asked = await currentIdentity();
	if (isOtherAccount(subject, asked.subject)) return startOver();
	// Session restore must not trigger global sign-in redirects — callers
	// decide whether to prompt login. skipUnauthorizedHandler keeps transport
	// from racing with clearBrokenAuthSession via onUnauthorized.
	const answer = await sdk.user.getMe({ skipUnauthorizedHandler: true }).then(
		(me) => ({ me }),
		(error: unknown) => ({ error }),
	);
	if (!isCurrent()) return null;
	if (isOtherAccount(asked.subject, (await currentIdentity()).subject))
		return startOver();
	if ("me" in answer) {
		setCachedMeProfile(asked.subject, answer.me);
		return signedInSession(asked.claims, answer.me);
	}
	const { error } = answer;
	if (!(error instanceof HttpError && error.status === 401)) {
		console.warn("[auth] Failed to load current user profile:", error);
		return null;
	}
	const current = getAuthSessionSnapshot();
	const decision = decideUnauthorizedRecovery({
		snapshot: current,
		rejectedGeneration:
			typeof error.authSessionVersion === "number"
				? error.authSessionVersion
				: current.generation,
		matchesRejectedToken: (candidate) =>
			matchesUnauthorizedErrorToken(error, candidate) === true,
	});
	if (decision.action === "ignore") return null;
	const cleared = await clearBrokenAuthSession({
		expectedGeneration: decision.expectedGeneration,
		rejectedToken: decision.rejectedToken,
	});
	if (!cleared) return null;
	clearCachedMeProfile(asked.subject);
	return unauthenticatedSession();
};

const restoreAuthSession = async (
	hostSubject: string | null,
	options: {
		confirmFirst: boolean;
		isCurrent: () => boolean;
		onConfirmed: (session: RestoredAuthSession) => void;
	},
): Promise<RestoredAuthSession> => {
	if (!(await hasRecoverableAuthSession())) return unauthenticatedSession();

	const { isCurrent, onConfirmed } = options;
	const claims = await getCurrentIdTokenClaims();
	const subject = typeof claims?.sub === "string" ? claims.sub : hostSubject;
	const confirmOnReconnect = () => {
		const stop = reachability.onReconnect(() => {
			stop();
			void confirm();
		});
	};
	const confirm = async () => {
		if (!isCurrent()) return;
		const confirmed = await confirmSession(subject, isCurrent);
		if (confirmed) onConfirmed(confirmed);
		else if (isCurrent()) confirmOnReconnect();
	};

	const cached = getCachedMeProfile(subject);
	if (cached && !options.confirmFirst) {
		void confirm();
		return signedInSession(claims, cached);
	}
	const confirmed = await confirmSession(subject, isCurrent);
	if (confirmed) return confirmed;
	confirmOnReconnect();
	return signedInSession(claims, cached);
};

class AuthStore {
	claims = $state<IdTokenClaims | null>(null);
	isAuthenticated = $state(false);
	loaded = $state(false);
	loading = $state(false);

	// userUuid from backend API (/api/me), used for ownership checks
	// against space.userUuid, session ownership, etc.
	_userUuid = $state<string | null>(null);
	profile = $state<UserProfile | null>(null);
	email = $state<string | null>(null);
	/** Native host subject; a browser uses `claims.sub`. */
	hostSubject = $state<string | null>(null);

	// Shared promise for in-flight ensureLoaded calls so concurrent callers all wait
	private _loadPromise: Promise<void> | null = null;
	private restoreRun = 0;

	get userUuid(): string | null {
		return this._userUuid;
	}

	get subject(): string | null {
		const sub = this.claims?.sub?.trim();
		return sub || this.hostSubject;
	}

	async ensureLoaded(force = false) {
		if (this.loaded && !force) return;
		if (this.loading && this._loadPromise) return this._loadPromise;

		this.loading = true;
		const run = ++this.restoreRun;
		this._loadPromise = (async () => {
			try {
				const applySession = (restored: RestoredAuthSession) => {
					if (run !== this.restoreRun) return;
					this.isAuthenticated = restored.isAuthenticated;
					this.claims = restored.claims;
					this._userUuid = restored.userUuid;
					this.profile = restored.profile;
					this.email = restored.email;
					this.loaded = true;
					setSessionHint(restored.isAuthenticated);
				};
				this.hostSubject = (await getHostSessionIdentity())?.subject ?? null;
				const isCurrent = () => run === this.restoreRun;
				const applyConfirmed = (confirmed: RestoredAuthSession) => {
					if (!isCurrent()) return;
					if (this.isAuthenticated && !confirmed.isAuthenticated) {
						window.location.reload();
						return;
					}
					applySession(confirmed);
				};
				applySession(
					await restoreAuthSession(this.hostSubject, {
						confirmFirst: force,
						isCurrent,
						onConfirmed: applyConfirmed,
					}),
				);
			} finally {
				this.loading = false;
				this._loadPromise = null;
			}
		})();

		return this._loadPromise;
	}

	async updateProfile(input: {
		displayName?: string;
		avatarUrl?: string | null;
		username?: string | null;
	}) {
		const previousUsername = this.profile?.username;
		const { profile } = await sdk.user.updateProfile(input);
		this.profile = profile;
		if (previousUsername && profile.username)
			renameSpaceOwner(previousUsername, profile.username);
		if (this._userUuid) {
			setCachedMeProfile(this.subject, {
				uuid: this._userUuid,
				profile,
				email: this.email,
			});
		}
		return profile;
	}

	reset() {
		this.restoreRun += 1;
		clearCachedMeProfile(this.subject);
		setSessionHint(false);
		this.claims = null;
		this.hostSubject = null;
		this.isAuthenticated = false;
		this.loaded = false;
		this.loading = false;
		this._userUuid = null;
		this.profile = null;
		this.email = null;
		this._loadPromise = null;
	}
}

export const authStore = new AuthStore();
