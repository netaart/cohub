<script lang="ts">
import type { ComponentProps, Snippet } from "svelte";
import Dialog from "#lib/components/Dialog.svelte";
import ModelSelectorList from "#lib/components/ModelSelectorList.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

type Props = ComponentProps<typeof ModelSelectorList> & {
	open: boolean;
	title?: string;
	footer?: Snippet;
};

const { open, title, footer, ...list }: Props = $props();
const locale = $derived(getLocale());
</script>

<Dialog {open} onClose={list.onClose} title={title ?? m.model_selector_title({}, { locale })} maxWidth="540px" height={list.header ? "min(70vh, 480px)" : undefined} scrollable={!list.header} {footer}>
	<ModelSelectorList {...list} />
</Dialog>
