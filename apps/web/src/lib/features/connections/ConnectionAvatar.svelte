<script lang="ts">
import type { ConnectorId } from "@neta-art/cohub";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import ConnectorMark from "./ConnectorMark.svelte";

type Size = "sm" | "md" | "lg";

const BADGE: Record<Size, string> = {
	sm: "h-3.5 w-3.5 rounded-[4px]",
	md: "h-4 w-4 rounded-[5px]",
	lg: "h-5 w-5 rounded-[6px]",
};

const {
	connector,
	name,
	avatarUrl,
	seed,
	size = "sm",
	ring = "ring-bg-primary",
	class: className = "",
}: {
	connector: ConnectorId;
	name: string;
	avatarUrl: string | null;
	seed: string;
	size?: Size;
	ring?: string;
	class?: string;
} = $props();
</script>

<span class="relative inline-flex shrink-0 {className}">
	<UserAvatar {name} {avatarUrl} {seed} {size} />
	<ConnectorMark {connector} class="absolute -right-1 -bottom-1 ring-2 {BADGE[size]} {ring}" />
</span>
