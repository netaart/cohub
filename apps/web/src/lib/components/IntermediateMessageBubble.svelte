<script lang="ts">
import type {
	MessageToolCallsFile,
	StoredIntermediateMessage,
} from "@cohub/protocol/model";
import ChatMessageBubble from "#lib/components/ChatMessageBubble.svelte";
import type { ModelCatalogItem } from "#lib/model-catalog.ts";
import type { ChatMessage } from "#lib/session-tree.ts";
import type { OpenWorkspaceFileTarget } from "#lib/workspace-file-links.ts";

type Props = {
	message: StoredIntermediateMessage;
	turnMeta?: unknown;
	streaming?: boolean;
	showMeta?: boolean;
	modelsCatalog?: ModelCatalogItem[];
	onLoadToolCalls?: () => Promise<MessageToolCallsFile | null>;
	onOpenFile?: (target: OpenWorkspaceFileTarget) => void;
	onOpenUrl?: (href: string, event: MouseEvent) => void | Promise<void>;
	onMarkdownRenderStart?: (message: ChatMessage) => void;
	onMarkdownRendered?: (message: ChatMessage) => void;
};

const {
	message,
	turnMeta,
	streaming = false,
	showMeta = true,
	modelsCatalog,
	onLoadToolCalls,
	onOpenFile,
	onOpenUrl,
	onMarkdownRenderStart,
	onMarkdownRendered,
}: Props = $props();
const chatMessage = $derived({
	id: message.id,
	sourceId: message.id,
	role: message.role,
	content: message.content,
	text: message.text ?? "",
	sequence: message.sequence ?? 0,
	blocks: [...message.content],
	createdAt: message.createdAt,
	meta: {
		messageKind:
			typeof message.meta?.messageKind === "string"
				? message.meta.messageKind
				: "assistant_intermediate",
		streaming,
		model: message.model,
		provider: message.provider,
		usage: message.usage,
		llmTiming: message.meta?.llmTiming,
		parentTurnMeta: turnMeta,
		durationMs: message.durationMs,
		stopReason: message.stopReason,
		errorMessage: message.errorMessage,
	},
	// Without an archived tool-calls object the content is already complete; a load would only
	// snapshot it and pin live tool input to whatever had streamed so far.
	toolCallsLoader: message.toolCallsObjectKey ? onLoadToolCalls : undefined,
} satisfies ChatMessage);
</script>

<ChatMessageBubble message={chatMessage} {showMeta} {modelsCatalog} {onOpenFile} {onOpenUrl} {onMarkdownRenderStart} {onMarkdownRendered} />
