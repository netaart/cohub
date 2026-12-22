import type {
	GenerationEstimateContentBlock,
	PublicGenerationDeclaration,
} from "@cohub/protocol/generation";

export type ComposerGeneration = {
	readonly model: PublicGenerationDeclaration | null;
	readonly models: readonly PublicGenerationDeclaration[];
	readonly parameters: Readonly<Record<string, unknown>>;
	readonly count: number;
	readonly media?: readonly GenerationEstimateContentBlock[];
	readonly customized?: boolean;
	readonly loading: boolean;
	readonly loaded: boolean;
	readonly error: string | null;
	unavailableReason?: (model: PublicGenerationDeclaration) => string | null;
	load: () => void;
	select: (modelId: string) => void;
	setParameter: (name: string, value: unknown) => void;
	setCount: (count: number) => void;
	reset: () => void;
};
