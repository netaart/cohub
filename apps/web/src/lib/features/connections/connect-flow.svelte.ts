import type { Connection, Connector } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { scopesNotEnabled } from "./capabilities.ts";
import {
	type ConnectionScan,
	followScan,
	type ScanUpdate,
} from "./connection-scan.ts";
import { upsertConnection } from "./connections-sync.ts";
import {
	connectionErrorText,
	createFailedText,
	scanFailedText,
} from "./connector-copy.ts";

export type ConnectStep =
	| { kind: "form"; connector: Connector; connection: Connection | null }
	| { kind: "scan"; connector: Connector; scan: ConnectionScan };

type Options = {
	locale: () => Locale;
	returnTo: (connection: Connection | null) => string;
	onConnected: (connection: Connection) => void;
};

export class ConnectFlow {
	step = $state<ConnectStep | null>(null);
	pending = $state(false);
	error = $state("");
	notEnabled = $state<string[] | null>(null);
	#following: ReturnType<typeof followScan> | null = null;
	#run = 0;

	constructor(private readonly options: Options) {
		$effect(() => () => this.cancel());
	}

	get #locale() {
		return this.options.locale();
	}

	#fail(caught: unknown, fallback: string, connector?: Connector) {
		this.error = connectionErrorText(
			caught,
			fallback,
			this.#locale,
			connector?.id,
		);
	}

	#done(connection: Connection) {
		upsertConnection(connection);
		this.cancel();
		this.options.onConnected(connection);
	}

	start(connector: Connector) {
		this.cancel();
		if (connector.connect === "qr") return this.#scan(connector, null);
		if (connector.fields.length > 0 || connector.capabilities.length > 0) {
			this.step = { kind: "form", connector, connection: null };
			return;
		}
		return this.#authorize(connector, null);
	}

	reconnect(
		connector: Connector,
		connection: Connection,
		options: { scopes?: string[]; edit?: boolean } = {},
	) {
		this.cancel();
		if (connector.connect === "qr") return this.#scan(connector, connection);
		if (options.edit && connector.fields.length > 0) {
			this.step = { kind: "form", connector, connection };
			return;
		}
		if (connector.connect === "oauth")
			return this.#authorize(connector, connection, {
				scopes: options.scopes,
			});
		return this.#create(connector, connection, {});
	}

	submitFields(fields: Record<string, string>, scopes?: string[]) {
		const step = this.step;
		if (step?.kind !== "form") return;
		if (step.connector.connect === "oauth")
			return this.#authorize(step.connector, step.connection, {
				fields,
				scopes,
			});
		return this.#create(step.connector, step.connection, fields);
	}

	submitCode(code: string) {
		const step = this.step;
		if (step?.kind !== "scan" || !this.#following) return;
		this.step = { ...step, scan: { ...step.scan, sending: true, error: "" } };
		void this.#following.submitCode(code);
	}

	restartScan() {
		const step = this.step;
		if (step?.kind === "scan")
			void this.#scan(step.connector, step.scan.connection);
	}

	cancel() {
		this.#run += 1;
		this.#following?.stop();
		this.#following = null;
		this.step = null;
		this.pending = false;
		this.error = "";
		this.notEnabled = null;
	}

	async #authorize(
		connector: Connector,
		connection: Connection | null,
		input: { scopes?: string[]; fields?: Record<string, string> } = {},
	) {
		const run = this.#run;
		this.pending = true;
		this.error = "";
		this.notEnabled = null;
		try {
			const authorization = await sdk.connections.authorize({
				connector: connector.id,
				...input,
				...(connection ? { connection: connection.id } : {}),
				returnTo: this.options.returnTo(connection),
			});
			if (run === this.#run) window.location.assign(authorization.url);
		} catch (caught) {
			if (run !== this.#run) return;
			this.pending = false;
			this.notEnabled = scopesNotEnabled(caught);
			this.#fail(
				caught,
				m.connections_start_failed({}, { locale: this.#locale }),
			);
		}
	}

	async #create(
		connector: Connector,
		connection: Connection | null,
		fields: Record<string, string>,
	) {
		const run = this.#run;
		this.pending = true;
		this.error = "";
		try {
			const created = await sdk.connections.create({
				connector: connector.id,
				fields,
				...(connection ? { connection: connection.id } : {}),
			});
			if (run === this.#run) this.#done(created);
		} catch (caught) {
			if (run !== this.#run) return;
			this.pending = false;
			this.#fail(
				caught,
				createFailedText(connector.id, this.#locale),
				connector,
			);
		}
	}

	async #scan(connector: Connector, connection: Connection | null) {
		this.#following?.stop();
		this.#following = null;
		const run = ++this.#run;
		this.pending = true;
		this.error = "";
		try {
			const authorization = await sdk.connections.authorize({
				connector: connector.id,
				...(connection ? { connection: connection.id } : {}),
			});
			if (run !== this.#run) return;
			this.step = {
				kind: "scan",
				connector,
				scan: {
					connector: connector.id,
					connection,
					url: authorization.url,
					step: "pending",
					sending: false,
					error: "",
				},
			};
			this.#following = followScan(sdk.connections, authorization, (update) =>
				this.#applyScan(run, update),
			);
		} catch (caught) {
			if (run !== this.#run) return;
			const text = connectionErrorText(
				caught,
				m.connections_start_failed({}, { locale: this.#locale }),
				this.#locale,
			);
			const step = this.step;
			if (step?.kind === "scan")
				this.step = {
					...step,
					scan: { ...step.scan, step: "failed", sending: false, error: text },
				};
			else this.error = text;
		} finally {
			if (run === this.#run) this.pending = false;
		}
	}

	#applyScan(run: number, update: ScanUpdate) {
		const step = this.step;
		if (run !== this.#run || step?.kind !== "scan") return;
		if (update.state === "completed") return this.#done(update.connection);
		const locale = this.#locale;
		if (update.state === "failed") {
			this.#following = null;
			this.step = {
				...step,
				scan: {
					...step.scan,
					step: "failed",
					sending: false,
					error: scanFailedText(update.reason, locale),
				},
			};
			return;
		}
		const problem =
			update.problem === "code_rejected"
				? m.connections_qr_code_rejected({}, { locale })
				: update.problem === "code_unsent"
					? m.connections_qr_code_unsent({}, { locale })
					: "";
		this.step = {
			...step,
			scan: {
				...step.scan,
				step: update.state,
				sending: false,
				error: problem,
			},
		};
	}
}
