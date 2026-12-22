<script lang="ts">
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import OsIcon from "./OsIcon.svelte";

const {
	machine,
	locale,
}: {
	machine: { name: string; os: string; online: boolean };
	locale: Locale;
} = $props();
</script>

<div class="flex min-w-0 items-center gap-2.5">
	<OsIcon os={machine.os} class="h-5 w-5 shrink-0 text-text-secondary" />
	<h1 class="truncate text-[18px] font-semibold tracking-tight text-text-primary" title={machine.name}>{machine.name}</h1>
	<span class="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-text-secondary">
		<span class="h-1.5 w-1.5 rounded-full {machine.online ? 'bg-success' : 'bg-text-placeholder'}" aria-hidden="true"></span>{machine.online ? m.machines_online({}, { locale }) : m.machines_offline({}, { locale })}
	</span>
</div>
