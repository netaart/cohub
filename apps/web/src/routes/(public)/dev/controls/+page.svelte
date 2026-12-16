<script lang="ts">
import {
	Check,
	Copy,
	GitCommitHorizontal,
	Mic,
	Plus,
	Trash2,
} from "lucide-svelte";
import AudioPlayer from "#lib/components/AudioPlayer.svelte";
import ComposerPicker from "#lib/components/composer/ComposerPicker.svelte";
import ComposerSelect from "#lib/components/composer/ComposerSelect.svelte";
import ComposerSubmitButton from "#lib/components/composer/ComposerSubmitButton.svelte";
import ComposerSurface from "#lib/components/composer/ComposerSurface.svelte";
import EntityIcon, {
	type EntityIconName,
} from "#lib/components/EntityIcon.svelte";
import ListRow from "#lib/components/list-page/ListRow.svelte";
import ListRowText from "#lib/components/list-page/ListRowText.svelte";
import OperationMark from "#lib/components/OperationMark.svelte";
import Segmented from "#lib/components/Segmented.svelte";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import ToggleSwitch from "#lib/components/ToggleSwitch.svelte";
import VideoPlayer from "#lib/components/VideoPlayer.svelte";
import type { ComposerMode } from "#lib/composer-mode.ts";
import { copyWithFeedback } from "#lib/copy-feedback.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { localizedThemeLabel } from "#lib/i18n/theme.ts";
import { m } from "#lib/paraglide/messages.js";
import { pinTheme } from "#lib/theme.svelte.ts";
import { RESOLVED_THEMES, type ResolvedTheme } from "#lib/theme-registry.ts";

let files = $state<FileList>();
let samples = $state<{ file: File; url: string }[]>([]);
$effect(() => {
	const next = Array.from(files ?? [])
		.slice(0, 4)
		.map((file) => ({ file, url: URL.createObjectURL(file) }));
	samples = next;
	return () => {
		for (const { url } of next) URL.revokeObjectURL(url);
	};
});
let theme = $state<ResolvedTheme>("riot");
let selected = $state("chat");
let composerMode = $state<ComposerMode>("agent");
let running = $state(false);
let listening = $state(false);
const actions = ["restore", "delete"] as const;
let counts = $state({ save: 0, restore: 0, delete: 0 });
let notice = $state<keyof typeof counts | null>(null);
let submission = $state(0);
let draft = $state("");
let attachment = $state(false);
const locale = $derived(getLocale());
const send = $derived(
	running
		? m.composer_stop_generation({}, { locale })
		: m.composer_send({}, { locale }),
);

const voice = $derived(
	listening
		? m.composer_stop_voice({}, { locale })
		: m.composer_start_voice({}, { locale }),
);
const restore = $derived(m.cp_restore_action({}, { locale }));
const remove = $derived(m.common_delete({}, { locale }));

function preview(action: keyof typeof counts) {
	notice = action;
	counts[action]++;
}

function submit() {
	if (!running) submission++;
	running = !running;
}

const options = $derived([
	{ value: "chat", label: m.composer_chat({}, { locale }) },
	{ value: "files", label: m.files_title({}, { locale }) },
	{ value: "scheduled", label: m.sidebar_tasks({}, { locale }) },
] satisfies { value: EntityIconName; label: string }[]);
const modeLabels = $derived<Record<ComposerMode, string>>({
	agent: m.composer_agent({}, { locale }),
	chat: m.composer_chat({}, { locale }),
	generate: m.composer_generate({}, { locale }),
	note: m.composer_note({}, { locale }),
});
const copy = $derived(m.copy({}, { locale }));
const mode = $derived(m.composer_mode({}, { locale }));
const activity = $derived(m.session_activity_running({}, { locale }));
const save = $derived(m.common_save({}, { locale }));
$effect(() => pinTheme(theme));
</script>

{#snippet voiceButton()}
	<button type="button" class="voice-record-button relative grid size-9 place-items-center" data-voice={listening ? "listening" : "idle"} aria-pressed={listening} aria-label={voice} title={voice} onclick={() => (listening = !listening)}>
		<Mic class="size-4" />
	</button>
{/snippet}

<main class="mx-auto h-full max-w-4xl overflow-y-auto p-5 sm:p-10">
	<header class="mb-8 flex items-center justify-between gap-3">
		<h1 class="text-2xl font-black">Cohub</h1>
		<label class="flex items-center gap-3 text-sm">{m.settings_theme({}, { locale })}
			<select class="rounded border border-border-subtle bg-bg-input p-2" bind:value={theme}>
				{#each RESOLVED_THEMES as id (id)}<option value={id}>{localizedThemeLabel(id, locale)}</option>{/each}
			</select>
		</label>
	</header>
	{#if theme === "riot"}
		<section class="proof" aria-label={localizedThemeLabel(theme, locale)}>
			<div class="space-identity">
			<svg class="mast" viewBox="0 0 300 96" aria-hidden="true">
				<path fill="var(--riot-print)" d="M4 41 140 9l-7 11 166-8-43 16 15 30-150 8 9 5L0 96l42-23Z" />
				<g transform="rotate(-4 150 48)" fill="var(--riot-paper)" stroke="var(--riot-ink)" stroke-width="10" paint-order="stroke" fill-rule="evenodd">
					<path d="M45 15 99 9l9 9-4 26-17 7 20 27-31 1-11-25-5 26-27 3Zm23 13-2 12 13-5 1-9Z" />
					<path d="m115 17 23-4-8 62-26 4Z" />
					<path d="M152 12 193 9l13 13-7 45-14 12-41-2-9-11 5-41Zm13 18-4 29 12-2 5-30Z" />
					<path d="m203 12 71-5-5 22-20 1-8 51-29-4 11-45-18 2Z" />
				</g>
				<path fill="var(--activity)" stroke="var(--riot-ink)" stroke-width="3" d="M24 4l9 13 17-2-10 12 5 14-15-7-16 10 3-16L4 19l17-1Z" />
			</svg>
			</div>
			<div class="samples">
				<div><ComposerSubmitButton buttonType="button" label={send} stop={running} {submission} onclick={submit} /><span>{send}</span></div>
				<div><button class="copy-feedback" aria-label={copy} data-copy-label={copy} title={copy} onclick={(event) => copyWithFeedback(event.currentTarget, draft || theme)}><Copy /><Check /></button><span>{copy}</span></div>
				<div><ToggleSwitch checked={running} label={activity} onchange={(value) => (running = value)} /><span>{activity}</span></div>
				<div><button class="watch" data-running={running} aria-pressed={running} aria-label={m.composer_agent({}, { locale })} onclick={() => (running = !running)}><span class="composer-activity" aria-hidden="true"></span></button><span>{m.composer_agent({}, { locale })}</span></div>
				<div><button class="imprint" aria-label={save} onclick={() => preview("save")}>{#key counts.save}<span class="checkpoint-stamp" data-completed={counts.save > 0 || undefined}>{save}</span>{/key}</button><span>{save}</span></div>
				<div>{@render voiceButton()}<span>{voice}</span></div>
				{#each actions as action (action)}
					{@const label = action === "restore" ? restore : remove}
					<div>
						<button class="operation" aria-label={label} onclick={() => preview(action)}>
							{#key counts[action]}<OperationMark operation={action} play={counts[action] > 0} />{/key}
						</button>
						<span>{label}</span>
					</div>
				{/each}
			</div>
		</section>
	{/if}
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
				<button class="menu-item" onclick={() => preview("save")}><GitCommitHorizontal />{m.cp_new_save({}, { locale })}</button>
				<div class="menu-separator"></div>
				<button class="menu-item" data-tone="danger" onclick={() => preview("delete")}><Trash2 />{m.common_delete({}, { locale })}</button>
			</div>
		</section>
		<section class="min-w-0 space-y-6">
			<Segmented {options} value={selected} label={mode} onchange={(value) => (selected = value)} />
			<div class="flex items-center gap-3 text-sm">
				<StatusGlyph tone={running ? "activity" : "muted"} motion={running ? "active" : "none"} />{activity}
				<ToggleSwitch checked={running} label={activity} onchange={(value) => (running = value)} />
				<button class="tool-key copy-feedback ml-auto" aria-label={copy} data-copy-label={copy} title={copy} onclick={(event) => copyWithFeedback(event.currentTarget, draft || theme)}><Copy class="size-4" /><Check class="size-4" /></button>
			</div>
			<ComposerSurface {running} onsubmit={submit}>
				{#if attachment}
					<button type="button" class="tag" onclick={() => (attachment = false)} aria-label={m.composer_remove_attachment({}, { locale })}>demo.md ×</button>
				{/if}
				<textarea class="w-full resize-none bg-transparent p-2 text-base outline-none placeholder:text-text-placeholder" aria-label={m.composer_placeholder({}, { locale })} placeholder={m.composer_placeholder({}, { locale })} bind:value={draft} onkeydown={(event) => {
					if (event.key !== "Enter" || event.shiftKey || event.isComposing || running) return;
					event.preventDefault();
					submit();
				}}></textarea>
				<div class="flex items-center justify-between gap-1">
					<button class="composer-attach icon-key size-8 shrink-0" type="button" aria-label={m.composer_add_attachment({}, { locale })} aria-pressed={attachment} onclick={() => (attachment = !attachment)}><Plus class="size-4" /></button>
					<ComposerSelect {options} value={selected} ariaLabel={mode} onchange={(value) => (selected = value)} />
					<ComposerPicker mode={composerMode} modeLabel={(item) => modeLabels[item]} onmodechange={(item) => (composerMode = item)} />
					<div class="ml-auto flex items-center gap-2">
						{@render voiceButton()}
						<ComposerSubmitButton
							label={send}
							stop={running}
							{submission}
							onclick={running ? (event) => { event.preventDefault(); running = false; } : undefined}
						/>
					</div>
				</div>
			</ComposerSurface>
			<div class="flex flex-wrap gap-3 text-sm">
				<button class="checkpoint-submit primary-key h-9 px-4" onclick={() => preview("save")}>{save}</button>
				<button class="secondary-key h-9 px-4" onclick={() => (notice = null)}>{m.common_cancel({}, { locale })}</button>
				<button class="danger-key h-9 px-4" onclick={() => preview("delete")}>{remove}</button>
				<button class="primary-key h-9 px-4" disabled>{save}</button>
			</div>
			<div class="flex flex-wrap items-center gap-3">
				<input class="min-w-0 flex-1 rounded border border-border-subtle bg-bg-input p-2 text-sm" aria-label={m.list_search({}, { locale })} placeholder={m.list_search({}, { locale })} />
				<ComposerSubmitButton buttonType="button" disabled loading label={m.common_loading({}, { locale })} />
			</div>
			{#if notice}
				{#key counts.save + counts.restore + counts.delete}
					<div class="workspace-notice toast-surface flex items-center gap-3 p-3 text-sm" class:restore-feedback={notice === "restore"} role="status">
						{#if notice === "save"}
							<span class="checkpoint-stamp tag" data-completed data-tone="brand"><GitCommitHorizontal class="size-4" />{save}</span>{m.save_checkpoint_ready({}, { locale })}
						{:else}
							<OperationMark operation={notice} />
							{notice === "restore" ? m.cp_restore_ready({}, { locale }) : m.file_deleted_notice({ name: "demo.md" }, { locale })}
						{/if}
					</div>
				{/key}
			{/if}
		</section>
	</div>
	<section class="mx-auto mt-10 max-w-2xl space-y-6 pb-10" id="playback">
		<label class="block text-sm font-semibold">
			{m.media_playback_sample({}, { locale })}
			<input type="file" accept="audio/*,video/*" multiple bind:files class="mt-3 block w-full text-xs file:mr-3 file:cursor-pointer file:bg-bg-surface file:px-3 file:py-2" />
		</label>
		{#each samples as sample (sample.url)}
			{#if sample.file.type.startsWith("video/")}
				<VideoPlayer src={sample.url} size={768} playsinline preload="metadata" aria-label={sample.file.name} class="max-h-[52vh] w-full" />
			{:else}
				<AudioPlayer src={sample.url} title={sample.file.name} subtitle={sample.file.type} />
			{/if}
		{/each}
	</section>
</main>

<style>
	.proof {
		position: relative;
		margin-block: 0 40px;
		padding-block: 0 24px;
		isolation: isolate;
	}
	.proof::before {
		content: "";
		position: absolute;
		inset: 6% -2% 0;
		z-index: -1;
		background: radial-gradient(var(--neutral-70) 1px, transparent 1.1px) 0 0 / 6px 6px, var(--bg-content);
		clip-path: polygon(0 17%, 74% 5%, 70% 10%, 100% 1%, 98% 85%, 100% 83%, 99% 97%, 38% 95%, 41% 98%, 1% 100%);
	}
	.proof .space-identity { justify-content: center; gap: 0; }
	.proof .space-identity::after { flex-basis: min(50%, 300px); margin-left: -7%; }
	.mast { width: min(52%, 260px); transform: rotate(-3deg); }
	.samples { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin-top: 12px; }
	.samples > div { display: grid; place-items: center; grid-template-rows: 96px 34px; }
	.samples > div > span { font-size: 12px; font-weight: 750; text-align: center; }
	.samples :global(button) { cursor: pointer; zoom: 2; }
	.samples :global(button:focus-visible) { outline: 2px solid var(--brand); outline-offset: 2px; }
	.samples .copy-feedback { --ticket-size: 24px; }
	.samples .watch { position: relative; width: 68px; height: 32px; }
	.samples .watch .composer-activity { inset: 0; margin: auto; }
	.samples .imprint { font-size: 10px; padding: 5px; }
	.samples .checkpoint-stamp { display: inline-flex; padding-block: 3px; }
	.samples .operation { display: grid; place-items: center; }
	.samples .voice-record-button { zoom: 2.4; }
	.samples .watch { max-width: 100%; }
	.samples > div { min-width: 0; }
	.samples button { touch-action: manipulation; }
	@media (max-width: 760px) {
		.samples > div { grid-template-rows: 78px 36px; }
		.samples .voice-record-button { zoom: 1.85; }
		.samples :global(button) { zoom: 1.5; }
	}
	@media (max-width: 560px) {
		.samples { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.samples > div { grid-template-rows: 72px 32px; }
		.samples > div > span { font-size: 11px; }
	}
</style>
