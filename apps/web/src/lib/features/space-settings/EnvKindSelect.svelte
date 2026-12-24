<script lang="ts">
import { tick } from "svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	secret,
	name,
	disabled = false,
	class: className = "",
	onchange,
}: {
	secret: boolean;
	name: string;
	disabled?: boolean;
	class?: string;
	onchange: (secret: boolean) => void | Promise<void>;
} = $props();
const locale = $derived(getLocale());
const kind = $derived(secret ? "secret" : "plain");

async function change(select: HTMLSelectElement) {
	await onchange(select.value === "secret");
	await tick();
	select.value = kind;
}
</script>

<select
	class="shrink-0 rounded-[5px] border border-border-subtle bg-bg-input px-1.5 text-[12px] text-text-secondary focus:border-brand/40 focus:outline-none disabled:opacity-60 {className}"
	aria-label={[name, m.space_env_kind({}, { locale })].filter(Boolean).join(" · ")}
	{disabled}
	value={kind}
	onchange={(event) => change(event.currentTarget)}
>
	<option value="secret">{m.space_env_secret({}, { locale })}</option>
	<option value="plain">{m.space_env_plain({}, { locale })}</option>
</select>
