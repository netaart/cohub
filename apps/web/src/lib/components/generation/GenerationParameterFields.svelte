<script lang="ts">
import type { GenerationParameterSpec } from "@cohub/protocol/generation";
import { parseGenerationJsonParameter } from "#lib/generation/generation-input.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { generationParameterLabel } from "./generation-labels.ts";

const {
	entries,
	parameters,
	onchange,
}: {
	entries: [string, GenerationParameterSpec][];
	parameters: Readonly<Record<string, unknown>>;
	onchange: (name: string, value: unknown) => void;
} = $props();

const locale = $derived(getLocale());
const auto = $derived(m.board_auto({}, { locale }));

function text(value: unknown) {
	return value === undefined || value === null ? "" : String(value);
}
</script>

{#each entries as [name, spec] (name)}
	<label class="parameter-row" title={spec.description}>
		<span>{generationParameterLabel(name, locale)}</span>
		{#if spec.type === "boolean"}
			<input type="checkbox" checked={(parameters[name] ?? spec.default) === true} onchange={(event) => onchange(name, event.currentTarget.checked)} />
		{:else if spec.type === "string" && spec.enum}
			<select value={text(parameters[name] ?? spec.default)} onchange={(event) => onchange(name, event.currentTarget.value || undefined)}>
				<option value="">{auto}</option>
				{#each spec.enum as value (value)}<option {value}>{value}</option>{/each}
			</select>
		{:else if spec.type === "number" || spec.type === "integer"}
			<input type="number" min={spec.min} max={spec.max} step={spec.type === "integer" ? 1 : "any"} value={text(parameters[name])} placeholder={spec.default === undefined ? auto : String(spec.default)} oninput={(event) => onchange(name, event.currentTarget.value ? Number(event.currentTarget.value) : undefined)} />
		{:else if spec.type === "array" || spec.type === "object"}
			{@const raw = parameters[name]}
			<input
				value={typeof raw === "string" ? raw : (JSON.stringify(raw) ?? "")}
				placeholder={JSON.stringify(spec.default) ?? auto}
				oninput={(event) => onchange(name, parseGenerationJsonParameter(spec.type, event.currentTarget.value))}
			/>
		{:else}
			<input value={text(parameters[name])} placeholder={spec.default === undefined ? auto : String(spec.default)} oninput={(event) => onchange(name, event.currentTarget.value || undefined)} />
		{/if}
	</label>
{/each}

<style>
	.parameter-row {
		display: grid;
		min-height: 34px;
		grid-template-columns: minmax(0, 1fr) minmax(90px, 140px);
		align-items: center;
		gap: 10px;
		padding: 3px 5px;
		font-size: 12px;
		color: var(--text-secondary);
	}
	.parameter-row input:not([type="checkbox"]),
	.parameter-row select {
		min-width: 0;
		height: 26px;
		border: 1px solid var(--border-subtle);
		border-radius: 5px;
		background: var(--bg-input);
		padding: 0 6px;
		font-size: 10px;
		color: var(--text-primary);
		outline: none;
	}
	.parameter-row input[type="checkbox"] {
		justify-self: end;
	}
	@media (pointer: coarse) {
		.parameter-row {
			min-height: 44px;
		}
		.parameter-row input:not([type="checkbox"]),
		.parameter-row select {
			height: 34px;
			font-size: 16px;
		}
	}
</style>
