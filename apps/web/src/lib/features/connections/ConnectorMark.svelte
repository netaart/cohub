<script lang="ts">
import type { ConnectorId } from "@neta-art/cohub";
import {
	Bot,
	Feather,
	GitPullRequest,
	Hash,
	MessageCircle,
	MessageSquare,
	Send,
	Zap,
} from "lucide-svelte";

const {
	connector,
	class: className = "",
}: { connector: ConnectorId; class?: string } = $props();

const TONES: Record<ConnectorId, string> = {
	dingtalk_bot:
		"border-provider-dingtalk-border bg-provider-dingtalk-bg text-provider-dingtalk",
	discord:
		"border-provider-discord-border bg-provider-discord-bg text-provider-discord",
	discord_bot:
		"border-provider-discord-border bg-provider-discord-bg text-provider-discord",
	feishu:
		"border-provider-feishu-border bg-provider-feishu-bg text-provider-feishu",
	feishu_bot:
		"border-provider-feishu-border bg-provider-feishu-bg text-provider-feishu",
	google: "border-border-subtle bg-bg-elevated text-text-primary",
	github: "border-border-subtle bg-bg-elevated text-text-primary",
	qq_bot: "border-border-subtle bg-bg-elevated text-text-tertiary",
	slack_bot:
		"border-provider-slack-border bg-provider-slack-bg text-provider-slack",
	telegram_bot:
		"border-provider-telegram-border bg-provider-telegram-bg text-provider-telegram",
	wechat:
		"border-provider-wechat-border bg-provider-wechat-bg text-provider-wechat",
};
const tone = $derived(TONES[connector]);
</script>

<span
	class="inline-flex shrink-0 items-center justify-center rounded-[8px] border {tone} {className}"
	aria-hidden="true"
>
	{#if connector === "discord"}
		<svg viewBox="0 0 24 24" class="h-[55%] w-[55%]" fill="currentColor">
			<path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.11 13.11 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.1.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
		</svg>
	{:else if connector === "dingtalk_bot"}
		<Zap class="h-[55%] w-[55%]" />
	{:else if connector === "google"}
		<svg viewBox="0 0 24 24" class="h-[55%] w-[55%]">
			<path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z" />
			<path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.23 1.06-3.72 1.06-2.87 0-5.31-1.94-6.18-4.55H2.16v2.84A11 11 0 0 0 12 23Z" />
			<path fill="#FBBC05" d="M5.82 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.16a11 11 0 0 0 0 9.86Z" />
			<path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.56 10.56 0 0 0 12 1a11 11 0 0 0-9.84 6.07l3.66 2.84C6.69 7.3 9.13 5.36 12 5.36Z" />
		</svg>
	{:else if connector === "github"}
		<GitPullRequest class="h-[55%] w-[55%]" />
	{:else if connector === "slack_bot"}
		<Hash class="h-[55%] w-[55%]" />
	{:else if connector === "telegram_bot"}
		<Send class="h-[55%] w-[55%]" />
	{:else if connector === "discord_bot"}
		<MessageSquare class="h-[55%] w-[55%]" />
	{:else if connector === "qq_bot" || connector === "wechat"}
		<MessageCircle class="h-[55%] w-[55%]" />
	{:else if connector === "feishu_bot"}
		<Bot class="h-[55%] w-[55%]" />
	{:else}
		<Feather class="h-[55%] w-[55%]" />
	{/if}
</span>
