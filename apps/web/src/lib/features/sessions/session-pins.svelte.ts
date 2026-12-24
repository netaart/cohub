import {
	type ChannelEnvelope,
	PINNED_LABEL_SYSTEM_KEY,
	type SessionRecord,
	type UserSessionListItem,
	type UserSessionSpaceSummary,
} from "@neta-art/cohub";
import { Pin, PinOff } from "lucide-svelte";
import { idbGet, idbPut } from "#lib/cache/db.ts";
import {
	canUseUserScopedCache,
	getCacheUserKeyAsync,
	pinnedSessionsKey,
} from "#lib/cache/keys.ts";
import type { MenuItem } from "#lib/context-menu/menu.ts";
import {
	chatsInbox,
	liveRow,
	sessionOf,
	spaceSummaryOf,
} from "#lib/features/sessions/chats-inbox.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { sessionStore } from "#lib/stores/session-store.ts";
import { getCachedSpaceRecord } from "#lib/stores/space-record-cache.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

const STORE = "session_lists" as const;
const REFRESH_DELAY_MS = 120;
const FAILED_MS = 4000;

type PinnedSessionsCacheRecord = {
	key: string;
	userKey: string;
	spaceId: "__user__";
	sessions: UserSessionListItem[];
	watermark: null;
	updatedAt: number;
	lastAccessedAt: number;
};

type PinnableSession = SessionRecord & {
	space?: UserSessionSpaceSummary | null;
};

type LabelAssignmentsPayload = {
	resourceType?: string;
	resourceAssignments?: Array<{
		resourceRef: string;
		assignments: Array<{ labelSystemKey?: string | null }>;
	}>;
};

class SessionPins {
	#rows = $state.raw<UserSessionListItem[]>([]);
	#ids = $derived(new Set(this.#rows.map((row) => row.id)));
	failed = $state(false);

	#userKey: string | null = null;
	#revision = 0;
	#pending = 0;
	#refreshDeferred = false;
	#refreshTimer = 0;
	#refreshSeq = 0;
	#writes: Promise<unknown> = Promise.resolve();
	#failedTimer = 0;
	#stop: (() => void) | null = null;

	get sessions(): UserSessionListItem[] {
		return this.#rows
			.filter((row) => !chatsInbox.suspendedSpaces.has(row.spaceId))
			.map(liveRow);
	}

	isPinned(sessionId: string) {
		return this.#ids.has(sessionId);
	}

	start(): () => void {
		if (this.#stop) return this.#stop;
		const stopEvents = sdk.onUserEvent((event) => this.#handleEvent(event));
		const stopGap = syncStatus.onGap(() => this.#scheduleRefresh());
		void this.#load();
		this.#stop = () => {
			stopEvents();
			stopGap();
			window.clearTimeout(this.#refreshTimer);
			this.#revision += 1;
			this.#userKey = null;
			this.#rows = [];
			this.#stop = null;
		};
		return this.#stop;
	}

	async setPinned(session: PinnableSession, pinned: boolean) {
		if (this.isPinned(session.id) === pinned) return;
		const space = pinned ? await this.#spaceOf(session) : null;
		if (this.isPinned(session.id) === pinned) return;
		await this.#mutate(
			pinned
				? [...this.#rows, { ...session, space } as UserSessionListItem]
				: this.#rows.filter((row) => row.id !== session.id),
			() => sdk.user.pins.setSession(session.id, pinned),
		);
	}

	toggle(session: PinnableSession) {
		return this.setPinned(session, !this.isPinned(session.id));
	}

	async reorder(ids: readonly string[]) {
		const byId = new Map(this.#rows.map((row) => [row.id, row]));
		const leading = ids.flatMap((id) => byId.get(id) ?? []);
		const listed = new Set(leading.map((row) => row.id));
		const next = [
			...leading,
			...this.#rows.filter((row) => !listed.has(row.id)),
		];
		const changed = next.findLastIndex(
			(row, index) => row !== this.#rows[index],
		);
		if (changed < 0) return;
		const prefix = next.slice(0, changed + 1).map((row) => row.id);
		await this.#mutate(next, () => sdk.user.pins.reorderSessions(prefix));
	}

	async #mutate(next: UserSessionListItem[], commit: () => Promise<unknown>) {
		const revision = ++this.#revision;
		const before = this.#rows;
		this.failed = false;
		this.#rows = next;
		this.#pending += 1;
		const write = this.#writes.then(commit);
		this.#writes = write.catch(() => undefined);
		try {
			await write;
		} catch (error) {
			console.warn("[session-pins] update failed", error);
			this.failed = true;
			window.clearTimeout(this.#failedTimer);
			this.#failedTimer = window.setTimeout(
				() => (this.failed = false),
				FAILED_MS,
			);
			if (revision === this.#revision) this.#rows = before;
		} finally {
			this.#refreshDeferred = true;
			this.#pending -= 1;
			if (this.#pending === 0 && this.#refreshDeferred) {
				this.#refreshDeferred = false;
				this.#scheduleRefresh();
			}
		}
	}

	async #spaceOf(session: PinnableSession) {
		if (session.space) return session.space;
		const known = chatsInbox.spaceSummary(session.spaceId);
		if (known) return known;
		const cached = await getCachedSpaceRecord(session.spaceId).catch(
			() => null,
		);
		return cached ? spaceSummaryOf(cached.space) : null;
	}

	async #load() {
		const userKey = await getCacheUserKeyAsync();
		if (!this.#stop || !canUseUserScopedCache(userKey)) return;
		this.#userKey = userKey;
		const revision = this.#revision;
		const cached = await idbGet<PinnedSessionsCacheRecord>(
			STORE,
			pinnedSessionsKey(userKey),
		).catch(() => null);
		if (cached && revision === this.#revision && this.#rows.length === 0) {
			sessionStore.seedAll(cached.sessions.map(sessionOf));
			this.#rows = cached.sessions;
		}
		await this.#refresh();
	}

	#scheduleRefresh() {
		window.clearTimeout(this.#refreshTimer);
		this.#refreshTimer = window.setTimeout(
			() => void this.#refresh(),
			REFRESH_DELAY_MS,
		);
	}

	async #refresh() {
		if (!this.#userKey) return;
		// A read racing an unsettled write can return pre-commit state; catch up once writes settle.
		if (this.#pending > 0) {
			this.#refreshDeferred = true;
			return;
		}
		const revision = this.#revision;
		const seq = ++this.#refreshSeq;
		try {
			const { sessions } = await sdk.user.pins.listSessions();
			if (revision !== this.#revision || seq !== this.#refreshSeq) return;
			sessionStore.mergeAll(sessions.map(sessionOf));
			this.#rows = sessions;
			void this.#persist();
		} catch (error) {
			console.warn("[session-pins] refresh failed", error);
		}
	}

	async #persist() {
		const userKey = this.#userKey;
		if (!userKey) return;
		const now = Date.now();
		const record: PinnedSessionsCacheRecord = {
			key: pinnedSessionsKey(userKey),
			userKey,
			spaceId: "__user__",
			sessions: this.#rows,
			watermark: null,
			updatedAt: now,
			lastAccessedAt: now,
		};
		await idbPut(STORE, record).catch((error) =>
			console.warn("[session-pins] cache write failed", error),
		);
	}

	#handleEvent(event: ChannelEnvelope) {
		if (event.type !== "label.assignments.updated") return;
		const payload = event.payload as LabelAssignmentsPayload;
		if (payload.resourceType !== "session") return;
		const unpinned = new Set(
			(payload.resourceAssignments ?? [])
				.filter(
					(entry) =>
						!entry.assignments.some(
							(assignment) =>
								assignment.labelSystemKey === PINNED_LABEL_SYSTEM_KEY,
						),
				)
				.map((entry) => entry.resourceRef),
		);
		if (this.#rows.some((row) => unpinned.has(row.id)))
			this.#rows = this.#rows.filter((row) => !unpinned.has(row.id));
		this.#scheduleRefresh();
	}
}

export const sessionPins = new SessionPins();

export function sessionPinEntry(session: PinnableSession): MenuItem {
	const locale = getLocale();
	const pinned = sessionPins.isPinned(session.id);
	return {
		id: "pin",
		label: pinned
			? m.session_unpin({}, { locale })
			: m.session_pin({}, { locale }),
		icon: pinned ? PinOff : Pin,
		run: () => void sessionPins.toggle(session),
	};
}
