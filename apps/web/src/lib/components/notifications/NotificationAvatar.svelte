<script lang="ts">
import type { Notice } from "@neta-art/cohub";
import SpaceAvatar from "#lib/components/SpaceAvatar.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import { spacesInbox } from "#lib/features/spaces/spaces-inbox.svelte.ts";

const { notice, size = "md" }: { notice: Notice; size?: "sm" | "md" } =
	$props();

const actor = $derived(notice.actors[0] ?? null);
const space = $derived(
	notice.spaceId ? spacesInbox.find(notice.spaceId) : undefined,
);
</script>

{#if actor}
	<UserAvatar name={actor.displayName} avatarUrl={actor.avatarUrl} seed={actor.userUuid} {size} />
{:else}
	<SpaceAvatar name={"spaceTitle" in notice.payload ? notice.payload.spaceTitle : null} profile={space?.publicProfile} seed={notice.spaceId} {size} />
{/if}
