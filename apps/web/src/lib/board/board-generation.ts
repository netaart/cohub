import type {
	CreateGenerationTaskRequest,
	GenerationContentBlock,
	GenerationContentSpec,
	GenerationParameterSpec,
	PublicGenerationDeclaration,
} from "@cohub/protocol/generation";
import type { TaskRunRecord } from "@neta-art/cohub";
import type { BoardRect, BoardTaskSnapshot } from "@neta-art/cohub/board";

export type BoardGenerationMediaType = "image" | "video" | "audio";

export type BoardGenerationReference = {
	id: string;
	type: BoardGenerationMediaType;
	url: string;
	label: string;
	role?: string;
};

const PENDING_TASK_GAP = 48;

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

function isGenerationContentBlock(
	value: unknown,
): value is GenerationContentBlock {
	const block = record(value);
	if (!block) return false;
	if (block.meta !== undefined && !record(block.meta)) return false;
	if (block.type === "text") return typeof block.text === "string";
	if (
		block.type !== "image" &&
		block.type !== "video" &&
		block.type !== "audio"
	)
		return false;
	const source = record(block.source);
	if (source?.type === "url") return typeof source.url === "string";
	return (
		source?.type === "base64" &&
		typeof source.mediaType === "string" &&
		typeof source.data === "string"
	);
}

export function regenerationRequestFromTaskRun(
	run: TaskRunRecord,
): CreateGenerationTaskRequest {
	const { spaceId } = run;
	if (run.taskType !== "generation" || !spaceId) {
		throw new Error("This task cannot be regenerated.");
	}
	const payload = record(run.payload);
	const data = record(payload?.data) ?? payload;
	const model = data?.model;
	const content = data?.content;
	const parameters = data?.parameters;
	const meta = data?.meta;
	if (
		typeof model !== "string" ||
		!model.trim() ||
		!Array.isArray(content) ||
		content.length === 0 ||
		!content.every(isGenerationContentBlock) ||
		(parameters !== undefined && !record(parameters)) ||
		(meta !== undefined && !record(meta))
	) {
		throw new Error("The original generation input is unavailable.");
	}
	const { boardContext: _boardContext, ...modelMeta } = (meta ?? {}) as Record<
		string,
		unknown
	>;
	return {
		spaceId,
		model,
		content,
		...(parameters === undefined
			? {}
			: { parameters: parameters as Record<string, unknown> }),
		...(Object.keys(modelMeta).length > 0 ? { meta: modelMeta } : {}),
	};
}

const RATIO_PATTERN = /^(\d+(?:\.\d+)?)\s*[x×:/]\s*(\d+(?:\.\d+)?)$/i;

export function generationAspectRatio(
	model: Pick<PublicGenerationDeclaration, "parameters">,
	parameters: Readonly<Record<string, unknown>>,
): number | undefined {
	for (const name of ["aspect_ratio", "ratio", "size"]) {
		const value = parameters[name] ?? model.parameters?.[name]?.default;
		const match =
			typeof value === "string" ? RATIO_PATTERN.exec(value.trim()) : null;
		const ratio = match ? Number(match[1]) / Number(match[2]) : Number.NaN;
		if (Number.isFinite(ratio) && ratio > 0) return ratio;
	}
	return undefined;
}

export function generationPromptFromContent(
	content: readonly GenerationContentBlock[],
): string {
	const block = content.find((candidate) => candidate.type === "text");
	return block?.type === "text" ? block.text : "";
}

export function pendingTaskPosition(
	source: BoardRect,
	card: { width: number },
) {
	return {
		x: source.x + source.width + PENDING_TASK_GAP + card.width / 2,
		y: source.y + source.height / 2,
	};
}

export function normalizeGenerationReferenceUrl(value: string): string | null {
	try {
		const url = new URL(value.trim());
		return url.protocol === "https:" || url.protocol === "http:"
			? value.trim()
			: null;
	} catch {
		return null;
	}
}

export function parseBoardGenerationReferences(
	value: unknown,
): BoardGenerationReference[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((candidate) => {
		if (!candidate || typeof candidate !== "object") return [];
		const reference = candidate as Record<string, unknown>;
		const url =
			typeof reference.url === "string"
				? normalizeGenerationReferenceUrl(reference.url)
				: null;
		if (
			typeof reference.id !== "string" ||
			(reference.type !== "image" &&
				reference.type !== "video" &&
				reference.type !== "audio") ||
			!url ||
			typeof reference.label !== "string"
		) {
			return [];
		}
		const role =
			typeof reference.role === "string" && reference.role.trim()
				? reference.role.trim()
				: undefined;
		return [
			{
				id: reference.id,
				type: reference.type,
				url,
				label: reference.label,
				...(role ? { role } : {}),
			},
		];
	});
}

type CountSpec = { required?: boolean; min?: number; max?: number };
type BoardContentSpec = GenerationContentSpec & {
	roleCounts?: Record<string, CountSpec>;
	roleSpecs?: Record<string, CountSpec>;
};

export function generationInputSpec(
	model: PublicGenerationDeclaration,
	type: "text" | BoardGenerationMediaType,
): BoardContentSpec | null {
	return model.content.input.find((spec) => spec.type === type) ?? null;
}

export function generationInputRoles(
	spec: BoardContentSpec | null | undefined,
): readonly string[] {
	if (!spec) return [];
	if (Array.isArray(spec.roles)) return spec.roles;
	if (spec.roleSpecs) return Object.keys(spec.roleSpecs);
	if (spec.roleCounts) return Object.keys(spec.roleCounts);
	return [];
}

function boardInputSupportError(
	model: PublicGenerationDeclaration,
	references: readonly BoardGenerationReference[] = [],
): string | null {
	if (
		Object.values(model.meta?.fields ?? {}).some(
			(spec) => spec.optional !== true,
		)
	) {
		return "This model requires additional metadata.";
	}
	if (
		model.content.input.some(
			(spec) => spec.type === "3d" && (spec.required || (spec.min ?? 0) > 0),
		)
	) {
		return "This model requires a 3D input.";
	}
	const { maxMedia }: typeof model.content & { maxMedia?: number } =
		model.content;
	if (maxMedia !== undefined && references.length > maxMedia) {
		return `Use at most ${maxMedia} media references.`;
	}
	for (const type of ["image", "video", "audio"] as const) {
		const count = references.filter(
			(reference) => reference.type === type,
		).length;
		if (count === 0) continue;
		const spec = generationInputSpec(model, type);
		if (
			!spec ||
			(typeof spec.max === "number" && count > spec.max) ||
			(spec.sources && !spec.sources.includes("url"))
		) {
			return "The selected model does not support these references.";
		}
	}
	return null;
}

export function supportsBoardGenerationComposer(
	model: PublicGenerationDeclaration,
	references: readonly BoardGenerationReference[] = [],
): boolean {
	if (model.operations) {
		return Object.keys(model.operations).some((operation) =>
			supportsBoardGenerationComposer(
				resolveBoardGenerationOperation(model, { operation }),
				references,
			),
		);
	}
	return Object.values(model.meta?.fields ?? {}).every(
		(spec) => spec.optional === true,
	);
}

export function modelAcceptsGenerationReferences(
	model: PublicGenerationDeclaration,
	references: readonly BoardGenerationReference[],
): boolean {
	const defaultView = resolveBoardGenerationOperation(model, {});
	if (boardInputSupportError(defaultView, references) === null) return true;
	return Object.keys(model.operations ?? {}).some((operation) =>
		modelAcceptsGenerationReferences(
			resolveBoardGenerationOperation(model, { operation }),
			references,
		),
	);
}

export function selectCompatibleBoardOperation(
	model: PublicGenerationDeclaration,
	references: readonly BoardGenerationReference[],
	parameters: Readonly<Record<string, unknown>> = {},
): string | undefined {
	if (
		parameters.operation !== undefined ||
		!model.operations ||
		!references.length
	) {
		return undefined;
	}
	const accepts = (operation: string) =>
		boardInputSupportError(
			resolveBoardGenerationOperation(model, { operation }),
			references,
		) === null;
	const defaultOperation = model.parameters?.operation?.default;
	if (
		typeof defaultOperation === "string" &&
		Object.hasOwn(model.operations, defaultOperation) &&
		accepts(defaultOperation)
	) {
		return defaultOperation;
	}
	return Object.keys(model.operations).find(accepts);
}

export function defaultGenerationReferenceRole(
	model: PublicGenerationDeclaration,
	type: BoardGenerationMediaType,
	references: readonly BoardGenerationReference[] = [],
): string | undefined {
	const spec = generationInputSpec(model, type);
	if (!spec) return undefined;
	for (const limits of [spec.roleSpecs, spec.roleCounts]) {
		for (const [role, bounds] of Object.entries(limits ?? {})) {
			const min = Math.max(bounds.required ? 1 : 0, bounds.min ?? 0);
			if (
				min > 0 &&
				references.filter((ref) => ref.type === type && ref.role === role)
					.length < min
			) {
				return role;
			}
		}
	}
	return spec.roleRequired ? generationInputRoles(spec)[0] : undefined;
}

export function normalizeBoardGenerationReferenceRoles(
	model: PublicGenerationDeclaration,
	references: readonly BoardGenerationReference[],
) {
	const normalized = [...references];
	for (const [index, ref] of normalized.entries()) {
		const roles = generationInputRoles(generationInputSpec(model, ref.type));
		if (ref.role && roles.includes(ref.role)) continue;
		normalized[index] = {
			...ref,
			role: defaultGenerationReferenceRole(model, ref.type, normalized),
		};
	}
	return normalized;
}

export function resolveBoardGenerationOperation(
	model: PublicGenerationDeclaration,
	parameters: Readonly<Record<string, unknown>>,
): PublicGenerationDeclaration {
	const name = parameters.operation ?? model.parameters?.operation?.default;
	const { operations } = model;
	if (
		!operations ||
		typeof name !== "string" ||
		!Object.hasOwn(operations, name)
	) {
		return model;
	}
	const operation = operations[name];
	return {
		...model,
		operations: undefined,
		content: {
			...model.content,
			...operation.content,
			input: [...model.content.input, ...(operation.content?.input ?? [])],
		},
		parameters: { ...model.parameters, ...operation.parameters },
	};
}

function validateInputCount(label: string, count: number, spec: CountSpec) {
	if (spec.required && count === 0) return `Add ${label} input.`;
	if (spec.min !== undefined && count < spec.min) {
		return `Add at least ${spec.min} ${label} input${spec.min === 1 ? "" : "s"}.`;
	}
	if (spec.max !== undefined && count > spec.max) {
		return `Use at most ${spec.max} ${label} input${spec.max === 1 ? "" : "s"}.`;
	}
	return null;
}

function validateTextInput(
	text: string,
	spec: GenerationContentSpec & {
		nonEmpty?: boolean;
		minChars?: number;
		minCodePoints?: number;
		maxCodePoints?: number;
	},
) {
	if (spec.nonEmpty && !text) return "Enter non-empty text.";
	if (spec.minChars !== undefined && text.length < spec.minChars) {
		return `Enter at least ${spec.minChars} characters.`;
	}
	if (spec.maxChars !== undefined && text.length > spec.maxChars) {
		return `Enter at most ${spec.maxChars} characters.`;
	}
	if (spec.minCodePoints !== undefined || spec.maxCodePoints !== undefined) {
		const count = Array.from(text).length;
		if (spec.minCodePoints !== undefined && count < spec.minCodePoints) {
			return `Enter at least ${spec.minCodePoints} characters.`;
		}
		if (spec.maxCodePoints !== undefined && count > spec.maxCodePoints) {
			return `Enter at most ${spec.maxCodePoints} characters.`;
		}
	}
	return null;
}

function validateReferenceRoles(
	spec: BoardContentSpec,
	references: readonly BoardGenerationReference[],
) {
	const roles = generationInputRoles(spec);
	for (const { role } of references) {
		if (spec.roleRequired && !role) {
			return `Choose a role for each ${spec.type} reference.`;
		}
		if (
			role !== undefined &&
			(spec.roles || spec.roleSpecs || spec.roleCounts) &&
			!roles.includes(role)
		) {
			return `Choose a valid role for each ${spec.type} reference.`;
		}
	}
	for (const limits of [spec.roleCounts, spec.roleSpecs]) {
		for (const [role, bounds] of Object.entries(limits ?? {})) {
			const count = references.filter((ref) => ref.role === role).length;
			const error = validateInputCount(`${role} ${spec.type}`, count, bounds);
			if (error) return error;
		}
	}
	return null;
}

export function validateBoardGenerationInput(input: {
	model: PublicGenerationDeclaration | null;
	prompt: string;
	references: readonly BoardGenerationReference[];
	parameters?: Readonly<Record<string, unknown>>;
}): string | null {
	if (!input.model) return "Select a model.";
	const model = resolveBoardGenerationOperation(
		input.model,
		input.parameters ?? {},
	);
	const { references } = input;
	const supportError = boardInputSupportError(model, references);
	if (supportError) return supportError;
	const text = input.prompt.trim();
	if (text && !generationInputSpec(model, "text")) {
		return "The selected model does not support text input.";
	}
	for (const spec of model.content.input) {
		if (spec.type === "text") {
			const error = (text || spec.required) && validateTextInput(text, spec);
			if (error) return error;
			const countError = validateInputCount("text", text ? 1 : 0, spec);
			if (countError) return countError;
		} else {
			const refs = references.filter((ref) => ref.type === spec.type);
			const error =
				validateInputCount(spec.type, refs.length, spec) ??
				validateReferenceRoles(spec, refs);
			if (error) return error;
		}
	}
	if (!text && references.length === 0) return "Add an input.";
	return null;
}

export { validateBoardGenerationInput as validateBoardGeneration };

type StringSpec = Extract<GenerationParameterSpec, { type: "string" }>;

function validateStringParameter(
	name: string,
	spec: StringSpec & {
		minLength?: number;
		maxLength?: number;
		pattern?: string;
		nonEmpty?: boolean;
		trim?: boolean;
		dimensions?: NonNullable<StringSpec["dimensions"]> & { allow?: string[] };
	},
	raw: unknown,
) {
	if (typeof raw !== "string") return `${name} must be text.`;
	const value = spec.trim ? raw.trim() : raw;
	if (spec.nonEmpty && !value.trim()) return `${name} must not be empty.`;
	if (spec.enum && !spec.enum.includes(value)) {
		return `Choose a valid ${name.replaceAll("_", " ")}.`;
	}
	if (spec.minLength !== undefined && value.length < spec.minLength) {
		return `${name} must be at least ${spec.minLength} characters.`;
	}
	if (spec.maxLength !== undefined && value.length > spec.maxLength) {
		return `${name} must be at most ${spec.maxLength} characters.`;
	}
	if (spec.pattern !== undefined) {
		let pattern: RegExp;
		try {
			pattern = new RegExp(spec.pattern, "u");
		} catch {
			return `${name} has an invalid pattern.`;
		}
		if (!pattern.test(value)) {
			return `${name} does not match the required pattern.`;
		}
	}
	if (!spec.dimensions || spec.dimensions.allow?.includes(value)) return null;

	const { min, max, multipleOf, separator = "x" } = spec.dimensions;
	const parts = value.split(separator);
	if (parts.length !== 2 || parts.some((part) => !/^\d+$/.test(part))) {
		return `Use WIDTH${separator}HEIGHT for ${name}.`;
	}
	const dimensions = parts.map(Number);
	if (min !== undefined && dimensions.some((n) => n < min)) {
		return `${name} must be at least ${min}.`;
	}
	if (max !== undefined && dimensions.some((n) => n > max)) {
		return `${name} must be at most ${max}.`;
	}
	if (
		multipleOf !== undefined &&
		dimensions.some((n) => n % multipleOf !== 0)
	) {
		return `${name} must use multiples of ${multipleOf}.`;
	}
	return null;
}

function validateNumericParameter(
	name: string,
	spec: Extract<GenerationParameterSpec, { type: "number" | "integer" }> & {
		ranges?: { min: number; max: number }[];
		values?: number[];
		disallow?: number[];
	},
	value: unknown,
) {
	if (
		typeof value !== "number" ||
		!Number.isFinite(value) ||
		(spec.type === "integer" && !Number.isInteger(value))
	) {
		return `${name} must be a valid ${spec.type}.`;
	}
	if (spec.min !== undefined && value < spec.min) {
		return `${name} must be at least ${spec.min}.`;
	}
	if (spec.max !== undefined && value > spec.max) {
		return `${name} must be at most ${spec.max}.`;
	}
	if (spec.multipleOf !== undefined) {
		const steps = value / spec.multipleOf;
		if (Math.abs(steps - Math.round(steps)) > 1e-9) {
			return `${name} must be a multiple of ${spec.multipleOf}.`;
		}
	}
	if (spec.values && !spec.values.includes(value)) {
		return `${name} must be one of: ${spec.values.join(", ")}.`;
	}
	if (spec.disallow?.includes(value)) return `${name} cannot be ${value}.`;
	if (
		spec.ranges &&
		!spec.ranges.some(({ min, max }) => min <= value && value <= max)
	) {
		const allowed = spec.ranges.map(({ min, max }) =>
			min === max ? min : `${min}..${max}`,
		);
		return `${name} must be within ${allowed.join(" or ")}.`;
	}
	return null;
}

function validateParameterValue(
	name: string,
	spec: GenerationParameterSpec,
	value: unknown,
): string | null {
	switch (spec.type) {
		case "string":
			return validateStringParameter(name, spec, value);
		case "integer":
		case "number":
			return validateNumericParameter(name, spec, value);
		case "boolean":
			return typeof value === "boolean"
				? null
				: `${name} must be true or false.`;
		case "object":
			return record(value) ? null : `${name} must be a JSON object.`;
		case "array":
			if (!Array.isArray(value)) return `${name} must be an array.`;
			if (spec.min !== undefined && value.length < spec.min) {
				return `${name} must contain at least ${spec.min} items.`;
			}
			if (spec.max !== undefined && value.length > spec.max) {
				return `${name} must contain at most ${spec.max} items.`;
			}
			if (spec.unique) {
				const keys = value.map((item) => JSON.stringify(item));
				if (new Set(keys).size !== value.length) {
					return `${name} must not contain duplicate items.`;
				}
			}
			for (const [index, item] of value.entries()) {
				const error = validateParameterValue(
					`${name}[${index}]`,
					spec.items,
					item,
				);
				if (error) return error;
			}
			return null;
	}
}

export function parseBoardGenerationDraftParameters(value: unknown) {
	const models: Record<string, Record<string, unknown>> = {};
	for (const [model, raw] of Object.entries(record(value) ?? {})) {
		const entries = Object.entries(record(raw) ?? {}).filter(
			([, parameter]) => parameter !== null,
		);
		if (entries.length) models[model] = Object.fromEntries(entries);
	}
	return models;
}

export function parseBoardGenerationJsonParameter(
	type: "array" | "object",
	text: string,
): unknown {
	if (!text.trim()) return undefined;
	try {
		const parsed: unknown = JSON.parse(text);
		return (type === "array" ? Array.isArray(parsed) : record(parsed))
			? parsed
			: text;
	} catch {
		return text;
	}
}

export function validateBoardGenerationParameters(
	model: PublicGenerationDeclaration | null,
	parameters: Readonly<Record<string, unknown>>,
): string | null {
	if (!model) return null;
	const active = resolveBoardGenerationOperation(model, parameters);
	for (const [name, spec] of Object.entries(active.parameters ?? {})) {
		const value = parameters[name];
		if (value === undefined || (value === null && spec.type === "object")) {
			if (spec.default === undefined && spec.optional !== true) {
				return `Set ${name.replaceAll("_", " ")}.`;
			}
			continue;
		}
		const error = validateParameterValue(name, spec, value);
		if (error) return error;
	}
	return null;
}

export function buildBoardGenerationContent(
	prompt: string,
	references: readonly BoardGenerationReference[],
): GenerationContentBlock[] {
	const content: GenerationContentBlock[] = [];
	const text = prompt.trim();
	if (text) content.push({ type: "text", text });
	for (const reference of references) {
		content.push({
			type: reference.type,
			source: { type: "url", url: reference.url },
			...(reference.role ? { meta: { role: reference.role } } : {}),
		});
	}
	return content;
}

export function pendingGenerationTaskSnapshot(input: {
	prompt: string;
	model: string;
	now?: string;
}): BoardTaskSnapshot {
	const prompt = input.prompt.replace(/\s+/g, " ").trim();
	const excerpt = prompt.slice(0, 480);
	return {
		taskType: "generation",
		status: "pending",
		title: excerpt.slice(0, 240) || "Media generation",
		model: input.model,
		...(excerpt ? { promptExcerpt: excerpt } : {}),
		artifactCount: 0,
		artifacts: [],
		updatedAt: input.now ?? new Date().toISOString(),
	};
}
