<script lang="ts">
import {
	currentUsagePercent,
	type UsageLimits,
	type UsageWindow,
} from "@neta-art/cohub";
import { RotateCcw } from "lucide-svelte";
import { minuteClock } from "#lib/clock.svelte.ts";
import {
	formatDurationUnit,
	formatResetTime,
	formatTimeUntil,
} from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

const { limits, locale }: { limits: readonly UsageLimits[]; locale: Locale } =
	$props();

function span(window: UsageWindow) {
	const minutes = window.minutes;
	const length = !minutes
		? null
		: minutes % 1440 === 0
			? formatDurationUnit(minutes / 1440, "day", locale)
			: minutes % 60 === 0
				? formatDurationUnit(minutes / 60, "hour", locale)
				: formatDurationUnit(minutes, "minute", locale);
	return [length, window.label].filter(Boolean).join(" ") || window.id;
}

const tone = (used: number) =>
	used >= 100 ? "error" : used >= 80 ? "warning" : undefined;
</script>

<div class="limits" role="group" aria-label={m.usage_limits({}, { locale })}>
	{#each limits as account (account.provider)}
		{#if limits.length > 1}<span class="account">{account.provider}</span>{/if}
		{#each account.windows as window (window.id)}
			{@const now = minuteClock.now}
			{@const used = currentUsagePercent(window, now)}
			{@const at = window.resetsAt && used > 0 ? window.resetsAt : null}
			{@const resets = at ? formatResetTime(at, locale) : null}
			{@const label = at && resets ? m.usage_limit_resets({ time: resets, relative: formatTimeUntil(at, locale, now) }, { locale }) : undefined}
			<div class="row" data-tone={tone(used)}>
				<span class="span">{span(window)}</span>
				<span class="bar" aria-hidden="true"><span style:width="{Math.min(used, 100)}%"></span></span>
				<span class="value">{used}%</span>
				<span class="reset" title={label}>
					{#if resets}<RotateCcw class="h-3 w-3 shrink-0" aria-hidden="true" /><span class="sr-only">{label}</span><span aria-hidden="true">{resets}</span>{/if}
				</span>
			</div>
		{/each}
	{/each}
</div>

<style>
.limits { display: grid; grid-template-columns: auto minmax(48px, 1fr) auto auto; align-items: center; column-gap: 10px; row-gap: 6px; font-size: 12px; color: var(--text-tertiary); }
.account { grid-column: 1 / -1; font-size: 11px; color: var(--text-placeholder); }
.row { display: contents; }
.span { white-space: nowrap; font-variant-numeric: tabular-nums; }
.bar { position: relative; height: 4px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--border-subtle) 80%, transparent); }
.bar > span { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--text-tertiary); transition: width .3s ease; }
.value { min-width: 3ch; text-align: right; font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.reset { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.row[data-tone="warning"] .bar > span { background: var(--color-warning); }
.row[data-tone="error"] .bar > span { background: var(--color-error); }
.row[data-tone="error"] .value { color: var(--color-error-soft); }
@media (prefers-reduced-motion: reduce) { .bar > span { transition: none; } }
</style>
