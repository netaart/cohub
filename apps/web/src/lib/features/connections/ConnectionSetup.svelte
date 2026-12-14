<script lang="ts">
import type { Connection } from "@neta-art/cohub";
import { Check, ExternalLink } from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	DINGTALK_CONSOLE,
	discordBotLinks,
	feishuConsole,
	slackWorkspaceLink,
	telegramBotLink,
} from "./connector-guide.ts";

const { connection, locale }: { connection: Connection; locale: Locale } =
	$props();

type Step = {
	done: boolean;
	title: string;
	detail: string;
	link?: { href: string; label: string };
};

const heard = $derived(Boolean(connection.health?.lastInboundAt));
const inSpace = $derived(connection.channels.length > 0);
const feishu = $derived(feishuConsole(connection.settings));

const steps = $derived.by((): Step[] => {
	const addToSpace: Step = {
		done: inSpace,
		title: m.connections_setup_step_space({}, { locale }),
		detail: m.connections_setup_step_space_detail({}, { locale }),
	};
	const firstMessage: Step = {
		done: heard,
		title: m.connections_setup_step_message({}, { locale }),
		detail:
			connection.connector === "wechat"
				? m.connections_setup_step_message_detail_direct({}, { locale })
				: m.connections_setup_step_message_detail({}, { locale }),
	};
	switch (connection.connector) {
		case "feishu_bot":
			return [
				addToSpace,
				{
					done: heard,
					title: m.connections_setup_step_events({}, { locale }),
					detail: m.connections_setup_step_events_detail({}, { locale }),
					link: {
						href: feishu.events ?? feishu.app,
						label: m.connections_open_console({}, { locale }),
					},
				},
				firstMessage,
			];
		case "discord_bot": {
			const links = discordBotLinks(connection);
			const intent = connection.settings.messageContent;
			return [
				{
					done: heard,
					title: m.connections_setup_step_invite({}, { locale }),
					detail: m.connections_setup_step_invite_detail({}, { locale }),
					...(links
						? {
								link: {
									href: links.invite,
									label: m.connections_invite_bot({}, { locale }),
								},
							}
						: {}),
				},
				...(intent && intent !== "unknown"
					? [
							{
								done: intent !== "disabled",
								title: m.connections_setup_step_intent({}, { locale }),
								detail: m.connections_setup_step_intent_detail({}, { locale }),
								...(links
									? {
											link: {
												href: links.portal,
												label: m.connections_open_console({}, { locale }),
											},
										}
									: {}),
							},
						]
					: []),
				addToSpace,
				firstMessage,
			];
		}
		case "dingtalk_bot":
			return [
				{
					done: heard,
					title: m.connections_setup_step_stream({}, { locale }),
					detail: m.connections_setup_step_stream_detail({}, { locale }),
					link: {
						href: DINGTALK_CONSOLE,
						label: m.connections_open_console({}, { locale }),
					},
				},
				addToSpace,
				firstMessage,
			];
		case "slack_bot": {
			const workspace = slackWorkspaceLink(connection);
			return [
				{
					done: heard,
					title: m.connections_setup_step_slack_invite({}, { locale }),
					detail: m.connections_setup_step_slack_invite_detail({}, { locale }),
					...(workspace
						? {
								link: {
									href: workspace,
									label: m.connections_open_slack({}, { locale }),
								},
							}
						: {}),
				},
				addToSpace,
				firstMessage,
			];
		}
		case "telegram_bot": {
			const chat = telegramBotLink(connection);
			return [
				addToSpace,
				chat
					? {
							...firstMessage,
							link: {
								href: chat,
								label: m.connections_open_telegram({}, { locale }),
							},
						}
					: firstMessage,
			];
		}
		default:
			return [addToSpace, firstMessage];
	}
});
</script>

<ol class="flex flex-col gap-3">
	{#each steps as step, index (step.title)}
		<li class="flex gap-3">
			<span
				class="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] {step.done ? 'bg-success-bg text-success-soft' : 'border border-border-subtle text-text-tertiary'}"
				aria-hidden="true"
			>
				{#if step.done}<Check class="h-3 w-3" />{:else}{index + 1}{/if}
			</span>
			<div class="min-w-0 flex-1">
				<p class="text-[13px] {step.done ? 'text-text-tertiary' : 'text-text-primary'}">{step.title}</p>
				{#if !step.done}
					<p class="mt-0.5 text-[12px] leading-[18px] text-text-tertiary">
						{step.detail}
						{#if step.link}
							<a href={step.link.href} target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex items-center gap-0.5 text-brand hover:underline">{step.link.label}<ExternalLink class="h-3 w-3" /></a>
						{/if}
					</p>
				{/if}
			</div>
		</li>
	{/each}
</ol>
