<script lang="ts">
import type { Connector } from "@neta-art/cohub";
import { CircleAlert, ExternalLink } from "lucide-svelte";
import { renderSVG } from "uqr";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import type { ConnectionScan } from "./connection-scan.ts";
import { connectorName } from "./connector-copy.ts";

const {
	id,
	connector,
	scan,
	locale,
	pending,
	onSubmitCode,
	onRestart,
	onCancel,
}: {
	id: string;
	connector: Connector;
	scan: ConnectionScan;
	locale: Locale;
	pending: boolean;
	onSubmitCode: (code: string) => void;
	onRestart: () => void;
	onCancel: () => void;
} = $props();

const CODE_PATTERN = "\\d{4,8}";
const CODE_MAX_LENGTH = 8;

const name = $derived(connectorName(connector.id, locale));
const waiting = $derived(
	!scan.error && (scan.step === "pending" || scan.step === "consented"),
);
const status = $derived.by(() => {
	if (scan.error) return scan.error;
	if (scan.step === "consented")
		return m.connections_qr_consented({}, { locale });
	if (scan.step === "code_required")
		return m.connections_qr_code_required({}, { locale });
	return m.connections_qr_pending({ connector: name }, { locale });
});

const qr = $derived.by(() => {
	if (scan.error || scan.step !== "pending") return "";
	try {
		return renderSVG(scan.url, {
			ecc: "M",
			border: 2,
			pixelSize: 4,
			blackColor: "#111111",
			whiteColor: "#ffffff",
		});
	} catch {
		return "";
	}
});

let code = $state("");

function typeCode(event: Event & { currentTarget: HTMLInputElement }) {
	code = event.currentTarget.value.replace(/\D/g, "").slice(0, CODE_MAX_LENGTH);
	event.currentTarget.value = code;
}

function takeFocus(node: HTMLElement) {
	const active = document.activeElement;
	if (
		!active ||
		active === document.body ||
		node.closest("form")?.contains(active)
	)
		node.focus();
}

function submit(event: SubmitEvent) {
	event.preventDefault();
	if (scan.step === "code_required" && !scan.sending) onSubmitCode(code);
}
</script>

<form
	{id}
	class="mt-1 mb-3 space-y-3 rounded-md border border-border-subtle bg-bg-surface p-3 sm:p-4"
	aria-labelledby="{id}-title"
	onsubmit={submit}
>
	<h3 id="{id}-title" class="sr-only">
		{m.connections_form_title({ connector: name }, { locale })}
	</h3>

	{#if qr}
		<div class="mx-auto w-44 overflow-hidden rounded-md [&>svg]:block [&>svg]:h-auto [&>svg]:w-full" aria-hidden="true">
			{@html qr}
		</div>
	{/if}

	<div class="flex items-start gap-2 text-[12px] leading-5 {scan.error ? 'text-error-soft' : 'text-text-secondary'}">
		{#if scan.error}
			<CircleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
		{:else if waiting}
			<Spinner class="mt-1 shrink-0 text-[12px]" />
		{/if}
		<p id="{id}-status" class="min-w-0 break-words" role="status">{status}</p>
	</div>

	{#if scan.step === "code_required"}
		<div class="flex flex-col gap-1">
			<label for="{id}-code" class="text-[12px] font-medium text-text-secondary">{m.connections_qr_code_label({}, { locale })}</label>
			<input
				id="{id}-code"
				name="code"
				type="text"
				inputmode="numeric"
				autocomplete="one-time-code"
				pattern={CODE_PATTERN}
				class="h-10 w-40 rounded-[5px] border border-border-subtle bg-bg-input px-3 font-mono text-[16px] tracking-[0.2em] text-text-primary transition-colors outline-none focus:border-brand sm:h-9 sm:text-[13px]"
				required
				aria-describedby="{id}-status"
				aria-invalid={scan.error ? "true" : undefined}
				readonly={scan.sending}
				value={code}
				oninput={typeCode}
				{@attach takeFocus}
			/>
		</div>
	{/if}

	<div class="flex justify-end gap-2">
		<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={onCancel}>
			{m.common_cancel({}, { locale })}
		</button>
		{#if scan.step === "failed"}
			<button type="button" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onRestart} {@attach takeFocus}>
				{#if pending}<Spinner class="text-[12px]" />{/if}
				{m.connections_qr_restart({}, { locale })}
			</button>
		{:else if scan.step === "code_required"}
			<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={scan.sending}>
				{#if scan.sending}<Spinner class="text-[12px]" />{/if}
				{m.connections_qr_submit({}, { locale })}
			</button>
		{:else if scan.step === "pending"}
			<a
				class="secondary-key h-10 px-3 text-[12px] sm:h-8"
				href={scan.url}
				target="_blank"
				rel="noopener noreferrer"
				aria-describedby="{id}-status"
				{@attach takeFocus}
			>
				{m.connections_qr_open({}, { locale })}
				<ExternalLink class="h-3.5 w-3.5" />
			</a>
		{/if}
	</div>
</form>
