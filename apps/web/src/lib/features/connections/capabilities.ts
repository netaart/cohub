import {
	CONNECTION_ERROR_CODES,
	type ConnectorAccessLevel,
	type ConnectorCapability,
	capabilityAccess,
	capabilityLevels,
	capabilityScopes,
	isHttpErrorCode,
} from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export type Access = Record<string, ConnectorAccessLevel | null>;

const NAMES: Record<string, (locale: Locale) => string> = {
	mail: (locale) => m.connections_capability_mail({}, { locale }),
	mail_send: (locale) => m.connections_capability_mail_send({}, { locale }),
	mail_events: (locale) => m.connections_capability_mail_events({}, { locale }),
	gmail: (locale) => m.connections_capability_gmail({}, { locale }),
	gmail_send: (locale) => m.connections_capability_gmail_send({}, { locale }),
	gmail_drafts: (locale) =>
		m.connections_capability_gmail_drafts({}, { locale }),
	messages: (locale) => m.connections_capability_messages({}, { locale }),
	docs: (locale) => m.connections_capability_docs({}, { locale }),
	wiki: (locale) => m.connections_capability_wiki({}, { locale }),
	base: (locale) => m.connections_capability_base({}, { locale }),
	sheets: (locale) => m.connections_capability_sheets({}, { locale }),
	drive: (locale) => m.connections_capability_drive({}, { locale }),
	calendar: (locale) => m.connections_capability_calendar({}, { locale }),
	tasks: (locale) => m.connections_capability_tasks({}, { locale }),
	minutes: (locale) => m.connections_capability_minutes({}, { locale }),
	approval_definitions: (locale) =>
		m.connections_capability_approval_definitions({}, { locale }),
	approval_instances: (locale) =>
		m.connections_capability_approval_instances({}, { locale }),
	approval_tasks: (locale) =>
		m.connections_capability_approval_tasks({}, { locale }),
	approval_resubmit: (locale) =>
		m.connections_capability_approval_resubmit({}, { locale }),
	approval_files: (locale) =>
		m.connections_capability_approval_files({}, { locale }),
	approval_events: (locale) =>
		m.connections_capability_approval_events({}, { locale }),
	chat: (locale) => m.connections_capability_chat({}, { locale }),
	group_messages: (locale) =>
		m.connections_capability_group_messages({}, { locale }),
	members: (locale) => m.connections_capability_members({}, { locale }),
	reactions: (locale) => m.connections_capability_reactions({}, { locale }),
	edits: (locale) => m.connections_capability_edits({}, { locale }),
};

export const capabilityName = (id: string, locale: Locale) =>
	Object.hasOwn(NAMES, id) ? NAMES[id](locale) : id;

export const levelName = (
	level: ConnectorAccessLevel | null,
	locale: Locale,
) =>
	level === "write"
		? m.connections_access_write({}, { locale })
		: level === "read"
			? m.connections_access_read({}, { locale })
			: m.connections_access_off({}, { locale });

const top = (capability: ConnectorCapability) =>
	capabilityLevels(capability).at(-1) ?? null;

export const heldAccess = (
	capabilities: readonly ConnectorCapability[],
	scopes: readonly string[],
): Access =>
	Object.fromEntries(
		capabilities.map((capability) => [
			capability.id,
			capabilityAccess(capability, scopes),
		]),
	);

export function outdated(
	capabilities: readonly ConnectorCapability[],
	scopes: readonly string[],
): Set<string> {
	const shared = new Map<string, number>();
	for (const capability of capabilities)
		for (const scope of capabilityScopes(capability, "write"))
			shared.set(scope, (shared.get(scope) ?? 0) + 1);
	return new Set(
		capabilities
			.filter((capability) => {
				const held = capabilityAccess(capability, scopes);
				const covered = held ? capabilityScopes(capability, held) : [];
				return capabilityScopes(capability, "write").some(
					(scope) =>
						shared.get(scope) === 1 &&
						scopes.includes(scope) &&
						!covered.includes(scope),
				);
			})
			.map((capability) => capability.id),
	);
}

export const everything = (capabilities: readonly ConnectorCapability[]) =>
	Object.fromEntries(
		capabilities.map((capability) => [capability.id, top(capability)]),
	);

export const isWhole = (
	capability: ConnectorCapability,
	scopes: readonly string[],
) => capabilityAccess(capability, scopes) === top(capability);

export function accessSummary(
	capabilities: readonly ConnectorCapability[],
	access: Access,
	locale: Locale,
) {
	return capabilities
		.filter((capability) => access[capability.id])
		.map(
			(capability) =>
				`${capabilityName(capability.id, locale)} · ${levelName(access[capability.id] ?? null, locale)}`,
		)
		.join(locale === "zh-CN" ? "、" : ", ");
}

export function accessFor(
	capabilities: readonly ConnectorCapability[],
	scopes: readonly string[],
): Access {
	const access: Access = {};
	for (const capability of capabilities) {
		if (
			capability.id === "mail_send" &&
			!scopes.includes("mail:user_mailbox.message:send")
		)
			continue;
		if (
			capability.id === "mail_events" &&
			!scopes.some(
				(scope) =>
					scope === "mail:event" ||
					scope.startsWith("mail:user_mailbox.event."),
			)
		)
			continue;
		const theirs = scopes.filter(
			(scope) =>
				!(
					capability.id === "approval_tasks" &&
					scope === "approval:instance:read"
				) && capabilityScopes(capability, "write").includes(scope),
		);
		if (theirs.length === 0) continue;
		access[capability.id] =
			capabilityLevels(capability).find((level) =>
				theirs.every((scope) =>
					capabilityScopes(capability, level).includes(scope),
				),
			) ?? null;
	}
	return access;
}

export function scopesNotEnabled(caught: unknown): string[] | null {
	if (!isHttpErrorCode(caught, CONNECTION_ERROR_CODES.scopesNotEnabled))
		return null;
	const scopes = (caught.body as { scopes?: unknown } | null)?.scopes;
	const named = Array.isArray(scopes)
		? scopes.filter((scope): scope is string => typeof scope === "string")
		: [];
	return named.length > 0 ? named : null;
}
