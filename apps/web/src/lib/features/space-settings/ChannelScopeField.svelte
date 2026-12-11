<script lang="ts">
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { scopeProblemText } from "./space-channel-copy.ts";
import type { ScopeDraft, ScopeProblem } from "./space-channels.ts";

let {
	id,
	scope = $bindable(),
	problem = null,
	disabled = false,
	locale,
}: {
	id: string;
	scope: ScopeDraft;
	problem?: ScopeProblem | null;
	disabled?: boolean;
	locale: Locale;
} = $props();

let chats = $state<HTMLTextAreaElement | null>(null);

export function focusChats() {
	chats?.focus();
}
</script>

<fieldset {disabled} class="min-w-0">
	<legend class="text-[13px] text-text-primary">{m.space_channel_chats({}, { locale })}</legend>
	<div class="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[12px] text-text-secondary">
		<label class="inline-flex min-h-6 items-center gap-2">
			<input type="radio" name="{id}-scope" checked={scope.every} onchange={() => { scope.every = true; }} />
			{m.space_channel_scope_every({}, { locale })}
		</label>
		<label class="inline-flex min-h-6 items-center gap-2">
			<input type="radio" name="{id}-scope" checked={!scope.every} onchange={() => { scope.every = false; }} />
			{m.space_channel_scope_some({}, { locale })}
		</label>
	</div>
	{#if !scope.every}
		<textarea
			bind:this={chats}
			bind:value={scope.chats}
			rows="2"
			spellcheck="false"
			autocapitalize="off"
			aria-label={m.space_channel_chat_ids({}, { locale })}
			aria-invalid={problem ? "true" : undefined}
			aria-describedby={problem ? `${id}-scope-problem` : undefined}
			placeholder={m.space_channel_chat_ids({}, { locale })}
			class="mt-2 block w-full resize-y rounded-[5px] border bg-bg-input px-2.5 py-2 font-mono text-[12px] leading-5 text-text-primary placeholder:font-sans placeholder:text-text-placeholder focus:outline-none disabled:opacity-60 {problem ? 'border-error-soft/60' : 'border-border-subtle focus:border-brand/40'}"
		></textarea>
		{#if problem}
			<p id="{id}-scope-problem" class="mt-1 text-[12px] leading-4 text-error-soft">{scopeProblemText(problem, locale)}</p>
		{/if}
	{/if}
</fieldset>
