<script lang="ts">
import {
	type ConnectorAccessLevel,
	type ConnectorCapability,
	capabilityAccess,
	capabilityLevels,
} from "@neta-art/cohub";
import Segmented from "#lib/components/Segmented.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	type Access,
	capabilityName,
	levelName,
	outdated,
} from "./capabilities.ts";

const {
	capabilities,
	access,
	granted = [],
	locale,
	disabled = false,
	onchange,
}: {
	capabilities: readonly ConnectorCapability[];
	access: Access;
	granted?: readonly string[];
	locale: Locale;
	disabled?: boolean;
	onchange: (id: string, level: ConnectorAccessLevel | null) => void;
} = $props();

type Choice = ConnectorAccessLevel | "off";

const stale = $derived(outdated(capabilities, granted));
</script>

<ul class="flex flex-col">
	{#each capabilities as capability (capability.id)}
		{@const choices = ["off", ...capabilityLevels(capability)] as Choice[]}
		{@const held = capabilityAccess(capability, granted)}
		{@const lowest = choices.indexOf(held ?? "off")}
		{@const name = capabilityName(capability.id, locale)}
		{@const changed = stale.has(capability.id) || (granted.length > 0 && (access[capability.id] ?? null) !== held)}
		<li class="flex min-h-10 items-center justify-between gap-3 border-b border-border-subtle py-1 last:border-b-0">
			<span class="flex min-w-0 items-center gap-1.5 text-[13px] text-text-primary">
				<span>{name}</span>
				<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-brand transition-opacity {changed ? 'opacity-100' : 'opacity-0'}" aria-hidden="true"></span>
			</span>
			<fieldset class="shrink-0" {disabled}>
				<Segmented
					label={name}
					options={choices.map((choice, index) => ({
						value: choice,
						label: choice === "write" && !capability.read
							? m.connections_access_enable({}, { locale })
							: levelName(choice === "off" ? null : choice, locale),
						disabled: index < lowest,
					}))}
					value={access[capability.id] ?? "off"}
					onchange={(choice) => onchange(capability.id, choice === "off" ? null : choice)}
				/>
			</fieldset>
		</li>
	{/each}
</ul>
{#if access.gmail_drafts && !access.gmail_send}
	<p class="mt-1 text-[12px] leading-[18px] text-text-secondary">{m.connections_google_drafts({}, { locale })}</p>
{/if}
