<script lang="ts">
import type { ContentBlock } from "@cohub/protocol/core";
import type {
	ContextCompactionMeta,
	SessionTurnRecord,
	StoredIntermediateMessage,
} from "@cohub/protocol/model";
import SystemCompactionNotice from "#lib/components/SystemCompactionNotice.svelte";
import { isCompactionMessage } from "#lib/session-turn-render.ts";

type Props = {
	turn: SessionTurnRecord;
	/** Live compaction messages of a running Turn; settled Turns read the summary. */
	messages?: StoredIntermediateMessage[];
	onLoadIntermediate?: (
		turn: SessionTurnRecord,
	) => Promise<StoredIntermediateMessage[]>;
};

const { turn, messages = [], onLoadIntermediate }: Props = $props();

let loaded = $state<StoredIntermediateMessage | null>(null);
let loading = false;

// The latest summary already folds in the earlier ones of the same Turn.
const message = $derived(loaded ?? messages.at(-1) ?? null);
const stats = $derived(turn.intermediateSummary?.compaction ?? null);
const compaction = $derived<
	Partial<ContextCompactionMeta> & Record<string, unknown>
>(
	(message?.meta?.compaction as
		| (Partial<ContextCompactionMeta> & Record<string, unknown>)
		| undefined) ?? {
		summarizedMessageCount: stats?.summarizedMessageCountTotal,
		tokensBefore: stats?.last?.tokensBefore,
		estimatedTokensAfter: stats?.last?.estimatedTokensAfter,
	},
);
const summary = $derived(
	message?.content.find(
		(block): block is Extract<ContentBlock, { type: "system_note" }> =>
			block.type === "system_note" && block.note_type === "compacted",
	)?.text ?? "",
);

async function loadSummary() {
	if (loading || !onLoadIntermediate) return;
	loading = true;
	try {
		loaded =
			(await onLoadIntermediate(turn)).filter(isCompactionMessage).at(-1) ??
			null;
	} finally {
		loading = false;
	}
}
</script>

{#if message || stats}
	<div class="px-[var(--chat-msg-inset)]">
		<SystemCompactionNotice
			variant="turn-boundary"
			{compaction}
			{summary}
			usage={message ? message.usage : stats?.usage}
			durationMs={message ? message.durationMs : stats?.durationMsTotal}
			onLoadSummary={() => void loadSummary()}
		/>
	</div>
{/if}
