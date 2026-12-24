<script lang="ts">
import type { MachineSpace } from "@neta-art/cohub";
import { CircleStop, Copy } from "lucide-svelte";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import { linkEntries, MENU_SEPARATOR } from "#lib/context-menu/menu.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { haptic } from "#lib/haptics.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { machineUserLabel } from "./format.ts";
import MachineRow from "./MachineRow.svelte";
import ServeFolder from "./ServeFolder.svelte";

const {
	machine,
	locale,
	owned = false,
}: {
	/** One of the user's machines, or one shared with them, named `<owner>/<name>`. */
	machine: { name: string; online: boolean; spaces: MachineSpace[] };
	locale: Locale;
	owned?: boolean;
} = $props();

let stopping = $state<string | null>(null);

function spaceStatus(space: MachineSpace) {
	if (space.status === "serving")
		return {
			tone: "success" as const,
			label: m.machines_space_serving({}, { locale }),
		};
	if (space.status === "error")
		return {
			tone: "warning" as const,
			label: m.machines_space_error({}, { locale }),
		};
	return {
		tone: "muted" as const,
		label: m.machines_space_offline({}, { locale }),
	};
}

async function unserve(space: MachineSpace) {
	if (!confirm(m.machines_unserve_confirm({ name: space.name }, { locale })))
		return;
	stopping = space.id;
	try {
		const result = await sdk.machines.unserve(machine.name, space.id);
		account.machines.update(() => result);
	} catch (caught) {
		alert(
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_unserve_failed({}, { locale }),
		);
	} finally {
		stopping = null;
	}
}

const isTheirs = (space: MachineSpace) => space.owner.id !== authStore.userUuid;

function menu(space: MachineSpace) {
	return {
		title: space.name,
		items: [
			...(isTheirs(space) ? [] : linkEntries(`/spaces/${space.id}`)),
			{
				id: "copy-path",
				label: m.machines_copy_path({}, { locale }),
				icon: Copy,
				run: () => {
					copyTextToClipboard(space.root).then(
						() => haptic("confirm"),
						() => haptic("reject"),
					);
				},
			},
			MENU_SEPARATOR,
			{
				id: "unserve",
				label: m.machines_unserve({ name: space.name }, { locale }),
				icon: CircleStop,
				danger: true,
				disabled: stopping !== null,
				run: () => void unserve(space),
			},
		],
	};
}
</script>

{#snippet body(space: MachineSpace)}
	{@const status = spaceStatus(space)}
	{@const problem = space.status === "error" ? [status.label, space.error].filter(Boolean).join(" · ") : null}
	<StatusGlyph tone={status.tone} label={status.label} class="[--status-glyph-size:6px]" />
	<span class="max-w-[60%] shrink-0 truncate text-[13px] text-text-primary underline-offset-2 group-hover/link:underline group-focus-visible/link:underline">{space.name}</span>
	<span class="min-w-0 flex-1 truncate text-[12px] {problem ? 'text-error-soft' : 'text-text-tertiary'}" title={[space.root, problem].filter(Boolean).join("\n")}>{problem ?? [space.root, isTheirs(space) && m.machines_space_of({ user: machineUserLabel(space.owner) }, { locale })].filter(Boolean).join(" · ")}</span>
{/snippet}

{#if machine.spaces.length > 0}
	<ul>
		{#each machine.spaces as space (space.id)}
			<li>
				<MachineRow {locale} menu={() => menu(space)} busy={stopping === space.id}>
					{#if isTheirs(space)}
						<div class="flex min-h-11 min-w-0 flex-1 items-center gap-3 sm:min-h-10">{@render body(space)}</div>
					{:else}
						<a href={`/spaces/${space.id}`} class="group/link flex min-h-11 min-w-0 flex-1 items-center gap-3 outline-none sm:min-h-10">{@render body(space)}</a>
					{/if}
				</MachineRow>
			</li>
		{/each}
	</ul>
{:else if owned || !machine.online}
	<p class="mb-3 text-[13px] leading-5 text-text-tertiary">{machine.online ? m.machines_no_spaces({}, { locale }) : m.machines_no_spaces_offline({}, { locale })}</p>
{/if}
{#if machine.online}<ServeFolder {machine} {locale} {owned} />{/if}
