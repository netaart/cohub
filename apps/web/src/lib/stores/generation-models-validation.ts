import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";

const CONTENT_TYPES = new Set(["text", "image", "video", "audio", "3d"]);
const SOURCE_TYPES = new Set(["url", "base64"]);
const MERGE_TYPES = new Set(["newline", "space", "concat"]);
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function optional(value: unknown, guard: (value: unknown) => boolean) {
	return value === undefined || guard(value);
}

function isString(value: unknown) {
	return typeof value === "string";
}

function isBoolean(value: unknown) {
	return typeof value === "boolean";
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function isCount(value: unknown): value is number {
	return isNumber(value) && Number.isInteger(value) && value >= 0;
}

function isPattern(value: unknown) {
	if (!isString(value)) return false;
	try {
		new RegExp(value, "u");
		return true;
	} catch {
		return false;
	}
}

function hasBounds(value: UnknownRecord, check = isNumber) {
	const { min, max } = value;
	return (
		(min === undefined || check(min)) &&
		(max === undefined || check(max)) &&
		(min === undefined || max === undefined || min <= max)
	);
}

function recordOf(value: unknown, guard: (item: unknown) => boolean) {
	return isRecord(value) && Object.values(value).every(guard);
}

function optionalArray(value: unknown, guard: (value: unknown) => boolean) {
	return value === undefined || (Array.isArray(value) && value.every(guard));
}

function absent(spec: UnknownRecord, ...keys: string[]) {
	return keys.every((key) => spec[key] === undefined);
}

function isDimensionsSpec(value: unknown) {
	return (
		isRecord(value) &&
		optional(value.separator, (item) => item === "x" || item === "*") &&
		optional(value.min, isNumber) &&
		optional(value.max, isNumber) &&
		optional(value.multipleOf, isNumber) &&
		optionalArray(value.allow, isString) &&
		[value.pixels, value.aspectRatio].every((range) =>
			optional(range, (item) => isRecord(item) && hasBounds(item)),
		)
	);
}

function isParameterSpec(value: unknown): boolean {
	if (
		!isRecord(value) ||
		!optional(value.optional, isBoolean) ||
		!optional(value.sdkOnly, isBoolean) ||
		!optional(value.description, isString)
	) {
		return false;
	}

	switch (value.type) {
		case "string":
			return (
				optional(value.default, isString) &&
				optionalArray(value.enum, isString) &&
				optionalArray(value.examples, isString) &&
				optional(value.dimensions, isDimensionsSpec) &&
				optional(value.pattern, isPattern) &&
				optional(value.minLength, isCount) &&
				optional(value.maxLength, isCount) &&
				optional(value.maxBytes, (n) => isCount(n) && n > 0) &&
				optional(value.trim, isBoolean) &&
				optional(value.nonEmpty, isBoolean) &&
				absent(value, "min", "max")
			);
		case "number":
		case "integer":
			return (
				optional(value.default, isNumber) &&
				optional(value.min, isNumber) &&
				optional(value.max, isNumber) &&
				optionalArray(value.examples, isNumber) &&
				optional(value.multipleOf, (n) => isNumber(n) && n > 0) &&
				optionalArray(
					value.ranges,
					(r) =>
						isRecord(r) && isNumber(r.min) && isNumber(r.max) && r.min <= r.max,
				) &&
				optionalArray(value.values, isNumber) &&
				optionalArray(value.disallow, isNumber) &&
				absent(value, "enum", "dimensions")
			);
		case "boolean":
			return (
				optional(value.default, isBoolean) &&
				optional(value.const, isBoolean) &&
				optionalArray(value.examples, isBoolean) &&
				absent(value, "enum", "dimensions", "min", "max")
			);
		case "object":
			return (
				optional(value.default, isRecord) &&
				optional(value.properties, isParameters) &&
				optionalArray(value.required, isString) &&
				optional(value.allowUnknown, isBoolean)
			);
		case "array":
			return (
				isRecord(value.items) &&
				isString(value.items.type) &&
				["string", "integer", "number", "object"].includes(value.items.type) &&
				isParameterSpec(value.items) &&
				hasBounds(value, isCount) &&
				optional(value.unique, isBoolean) &&
				optional(value.default, Array.isArray) &&
				optional(value.examples, Array.isArray)
			);
		default:
			return false;
	}
}

function isContentSpec(value: unknown): boolean {
	return (
		isRecord(value) &&
		CONTENT_TYPES.has(value.type as string) &&
		optional(value.required, isBoolean) &&
		optional(value.roleRequired, isBoolean) &&
		optional(value.min, isNumber) &&
		optional(value.max, isNumber) &&
		optional(value.description, isString) &&
		optionalArray(value.sources, (source) =>
			SOURCE_TYPES.has(source as string),
		) &&
		optionalArray(value.roles, isString) &&
		optional(value.minChars, isCount) &&
		optional(value.maxChars, isCount) &&
		optional(value.minCodePoints, isCount) &&
		optional(value.maxCodePoints, isCount) &&
		optional(value.trim, isBoolean) &&
		optional(value.nonEmpty, isBoolean) &&
		optional(value.roleCounts, (roles) =>
			recordOf(roles, (r) => isRecord(r) && hasBounds(r, isCount)),
		) &&
		optional(value.roleSpecs, (roles) =>
			recordOf(
				roles,
				(role) =>
					isRecord(role) &&
					hasBounds(role, isCount) &&
					optional(role.required, isBoolean),
			),
		) &&
		optionalArray(value.requires, (type) =>
			CONTENT_TYPES.has(type as string),
		) &&
		optional(value.media, isRecord) &&
		optional(value.blockMeta, isRecord) &&
		optional(value.url, isRecord) &&
		optional(value.merge, (merge) => MERGE_TYPES.has(merge as string)) &&
		optional(value.meta, isRecord)
	);
}

function isContent(value: unknown) {
	return (
		isRecord(value) &&
		Array.isArray(value.input) &&
		value.input.every(isContentSpec) &&
		optional(value.maxMedia, isCount)
	);
}

function isParameters(value: unknown) {
	return recordOf(value, isParameterSpec);
}

function isMetaSpec(value: unknown): boolean {
	if (!isRecord(value)) return false;
	const fields = optional(value.fields, isParameters);
	const variants =
		value.taskVariants === undefined ||
		(isRecord(value.taskVariants) &&
			Object.values(value.taskVariants).every(
				(variant) =>
					isRecord(variant) &&
					optional(variant.description, isString) &&
					optionalArray(variant.required, isString) &&
					optionalArray(variant.requiredContent, (type) =>
						CONTENT_TYPES.has(type as string),
					) &&
					optional(variant.sendTask, isBoolean),
			));
	return fields && optional(value.taskField, isString) && variants;
}

export function isValidCachedGenerationModel(
	value: unknown,
): value is PublicGenerationDeclaration {
	return (
		isRecord(value) &&
		(value.schema === "neta.generation.model.v1" ||
			value.schema === "neta.generation.model.v2") &&
		typeof value.model === "string" &&
		value.model.trim() !== "" &&
		optional(value.title, isString) &&
		optional(value.category, isString) &&
		optional(value.description, isString) &&
		optional(value.hidden, isBoolean) &&
		optional(value.allowUnknownParameters, isBoolean) &&
		isContent(value.content) &&
		optional(value.parameters, isParameters) &&
		optional(value.operations, (ops) =>
			recordOf(
				ops,
				(op) =>
					isRecord(op) &&
					optional(op.content, isContent) &&
					optional(op.parameters, isParameters),
			),
		) &&
		(value.meta === undefined || isMetaSpec(value.meta)) &&
		(value.examples === undefined || Array.isArray(value.examples))
	);
}
