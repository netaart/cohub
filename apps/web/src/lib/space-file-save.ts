import type { SpaceFileSaveSource } from "@neta-art/cohub";
import type { SaveSource } from "#lib/downloads.svelte.ts";

type SavableFiles = {
	saveSource: (path: string) => Promise<SpaceFileSaveSource>;
};

export async function spaceFileSource(
	files: SavableFiles,
	path: string,
): Promise<SaveSource> {
	const saved = await files.saveSource(path);
	return saved.kind === "url"
		? { kind: "attachment", url: saved.url }
		: { kind: "blob", blob: saved.blob };
}
