import {
	APPROVAL_MODES,
	type ApprovalMode,
	type HarnessKind,
	type LocalHarness,
} from "@cohub/protocol/runtime";
import type {
	HarnessCommand,
	RuntimeCapabilities,
	UsageLimits,
} from "@neta-art/cohub";
import { Eye, Shield, ShieldCheck, ShieldOff } from "lucide-svelte";
import type { ComponentProps } from "svelte";
import type ModelSelectorList from "#lib/components/ModelSelectorList.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import type { LocalModelSelection } from "#lib/model-catalog.ts";
import { m } from "#lib/paraglide/messages.js";

export type ModelListProps = Omit<
	ComponentProps<typeof ModelSelectorList>,
	"onClose" | "onSelect" | "header" | "fill" | "catalogKey" | "pinKey"
>;

export type CloudModels = {
	list: ModelListProps;
	onOpen?: () => void;
	label: string;
	ariaLabel?: string;
	meta: Array<string | { text: string; brand?: boolean }>;
};

export type ComposerRuntime = {
	readonly harness: HarnessKind;
	readonly model: LocalModelSelection | null;
	readonly approvalMode: ApprovalMode | null;
	readonly local: boolean;
	readonly online: boolean;
	readonly harnesses: readonly LocalHarness[];
	readonly models: RuntimeCapabilities["models"];
	readonly commands: readonly HarnessCommand[];
	limitsFor(harness: LocalHarness): readonly UsageLimits[];
	modelFor(harness: LocalHarness): LocalModelSelection | null;
	approvalFor(harness: LocalHarness): {
		modes: readonly ApprovalMode[];
		mode: ApprovalMode | null;
	};
	refresh(harness: LocalHarness): void;
	select(harness: HarnessKind, model?: LocalModelSelection): void;
	setApproval(harness: LocalHarness, mode: ApprovalMode): void;
};

/** Every mode is listed; one the Runtime does not enforce stays disabled, except `inherit`. */
export const approvalMenuOptions = (
	offered: readonly ApprovalMode[],
	selected: ApprovalMode,
) =>
	APPROVAL_MODES.map((mode) => ({
		mode,
		checked: mode === selected,
		disabled: mode !== "inherit" && !offered.includes(mode),
	}));

export const approvalIcons = {
	inherit: Shield,
	auto: ShieldCheck,
	full_access: ShieldOff,
	read_only: Eye,
} satisfies Record<ApprovalMode, unknown>;

export const approvalLabel = (mode: ApprovalMode, locale: Locale) =>
	({
		inherit: m.runtime_approval_inherit,
		auto: m.runtime_approval_auto,
		full_access: m.runtime_approval_full_access,
		read_only: m.runtime_approval_read_only,
	})[mode]({}, { locale });
