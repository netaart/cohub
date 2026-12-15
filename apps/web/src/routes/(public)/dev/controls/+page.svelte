<script lang="ts">
import { Check, Copy, GitCommitHorizontal, Plus, Trash2 } from "lucide-svelte";
import ComposerSelect from "#lib/components/composer/ComposerSelect.svelte";
import ComposerSubmitButton from "#lib/components/composer/ComposerSubmitButton.svelte";
import ComposerSurface from "#lib/components/composer/ComposerSurface.svelte";
import EntityIcon, {
	type EntityIconName,
} from "#lib/components/EntityIcon.svelte";
import ListRow from "#lib/components/list-page/ListRow.svelte";
import ListRowText from "#lib/components/list-page/ListRowText.svelte";
import Segmented from "#lib/components/Segmented.svelte";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import { copyWithFeedback } from "#lib/copy-feedback.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { localizedThemeLabel } from "#lib/i18n/theme.ts";
import { m } from "#lib/paraglide/messages.js";
import { pinTheme } from "#lib/theme.svelte.ts";
import { RESOLVED_THEMES, type ResolvedTheme } from "#lib/theme-registry.ts";

let theme = $state<ResolvedTheme>("riot");
let selected = $state("chat");
let running = $state(false);
let saved = $state(false);
let draft = $state("");
const locale = $derived(getLocale());
const options = $derived([
	{ value: "chat", label: m.composer_chat({}, { locale }) },
	{ value: "files", label: m.files_title({}, { locale }) },
	{ value: "scheduled", label: m.sidebar_tasks({}, { locale }) },
] satisfies { value: EntityIconName; label: string }[]);
const copy = $derived(m.copy({}, { locale }));
const mode = $derived(m.composer_mode({}, { locale }));
const activity = $derived(m.session_activity_running({}, { locale }));
const save = $derived(m.common_save({}, { locale }));
$effect(() => pinTheme(theme));
</script>

<main class="mx-auto h-full max-w-4xl overflow-y-auto p-5 sm:p-10">
	<header class="mb-8 flex items-center justify-between gap-3">
		<h1 class="text-2xl font-black">Cohub</h1>
		<label class="flex items-center gap-3 text-sm">{m.settings_theme({}, { locale })}
			<select class="rounded border border-border-subtle bg-bg-input p-2" bind:value={theme}>
				{#each RESOLVED_THEMES as id (id)}<option value={id}>{localizedThemeLabel(id, locale)}</option>{/each}
			</select>
		</label>
	</header>
	<div class="grid gap-8 sm:grid-cols-[minmax(190px,1fr)_2fr]">
		<section class="min-w-0 space-y-5">
			<div class="flex flex-wrap gap-3">
				{#each ["spaces", "chat", "files", "apps", "search", "inbox", "settings"] as name (name)}
					<EntityIcon name={name as EntityIconName} class="size-5" />
				{/each}
			</div>
			<div class="space-y-1">
				{#each options as item (item.value)}
					<ListRow density="compact" class="session-row" href="#{item.value}" onclick={(event) => { event.preventDefault(); selected = item.value; }} aria-current={selected === item.value ? "page" : undefined} active={selected === item.value}>
						{#snippet leading()}<EntityIcon name={item.value} class="size-5" />{/snippet}
						<ListRowText title={item.label} />
					</ListRow>
				{/each}
			</div>
			<div class="menu-surface p-1">
				<button class="menu-item" onclick={() => (draft = "")}><Plus />{m.chat_new_chat({}, { locale })}</button>
				<button class="menu-item" onclick={() => (saved = true)}><GitCommitHorizontal />{m.cp_new_save({}, { locale })}</button>
				<div class="menu-separator"></div>
				<button class="menu-item" data-tone="danger" onclick={() => (saved = false)}><Trash2 />{m.common_delete({}, { locale })}</button>
			</div>
		</section>
		<section class="min-w-0 space-y-6">
			<Segmented {options} value={selected} label={mode} onchange={(value) => (selected = value)} />
			<div class="flex items-center gap-3 text-sm">
				<StatusGlyph tone={running ? "activity" : "muted"} motion={running ? "active" : "none"} />{activity}
				<ToggleSwitch checked={running} label={activity} onchange={(value) => (running = value)} />
				<button class="tool-key copy-feedback ml-auto" aria-label={copy} data-copy-label={copy} title={copy} onclick={(event) => copyWithFeedback(event.currentTarget, draft || theme)}><Copy class="size-4" /><Check class="size-4" /></button>
			</div>
			<ComposerSurface>
				<textarea class="w-full resize-none bg-transparent p-2 text-base outline-none placeholder:text-text-placeholder" aria-label={m.composer_placeholder({}, { locale })} placeholder={m.composer_placeholder({}, { locale })} bind:value={draft}></textarea>
				<div class="flex items-center justify-between">
					<ComposerSelect {options} value={selected} ariaLabel={mode} onchange={(value) => (selected = value)} />
					<ComposerSubmitButton
						buttonType="button"
						label={running ? m.composer_stop_generation({}, { locale }) : m.composer_send({}, { locale })}
						stop={running}
						onclick={() => (running = !running)}
					/>
				</div>
			</ComposerSurface>
			<div class="flex flex-wrap gap-3 text-sm">
				<button class="primary-key h-9 px-4" onclick={() => (saved = true)}>{save}</button>
				<button class="secondary-key h-9 px-4" onclick={() => (saved = false)}>{m.common_cancel({}, { locale })}</button>
				<button class="danger-key h-9 px-4" onclick={() => (saved = false)}>{m.common_delete({}, { locale })}</button>
				<button class="primary-key h-9 px-4" disabled>{save}</button>
			</div>
			<div class="flex flex-wrap items-center gap-3">
				<input class="min-w-0 flex-1 rounded border border-border-subtle bg-bg-input p-2 text-sm" aria-label={m.list_search({}, { locale })} placeholder={m.list_search({}, { locale })} />
				<ComposerSubmitButton buttonType="button" disabled loading label={m.common_loading({}, { locale })} />
			</div>
			{#if saved}
				<div class="toast-surface flex items-center gap-3 p-3 text-sm" role="status"><span class="checkpoint-stamp tag" data-tone="brand"><GitCommitHorizontal class="size-4" />{save}</span>{m.save_checkpoint_ready({}, { locale })}</div>
			{/if}
		</section>
	</div>
</main>
