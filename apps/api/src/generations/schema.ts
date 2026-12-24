import { createGenerationClient, type GenerateRequest, type GenerationModelDeclaration } from "@neta-art/generation";
import { GENERATION_COUNT_MAX } from "@cohub/protocol/generation";
import * as z from "zod";

const metaSchema = z.record(z.string(), z.unknown());
const MAX_BASE64_CHARS = 14 * 1024 * 1024;

const generationSourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), url: z.string().url() }),
  z.object({ type: z.literal("base64"), mediaType: z.string().min(1), data: z.string().min(1).max(MAX_BASE64_CHARS) }),
]);

export const generationContentBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string(), meta: metaSchema.optional() }),
  z.object({ type: z.literal("image"), source: generationSourceSchema, meta: metaSchema.optional() }),
  z.object({ type: z.literal("video"), source: generationSourceSchema, meta: metaSchema.optional() }),
  z.object({ type: z.literal("audio"), source: generationSourceSchema, meta: metaSchema.optional() }),
  z.object({ type: z.literal("3d"), source: generationSourceSchema, meta: metaSchema.optional() }),
]);

export const generationCountSchema = z.number().int().min(1).max(GENERATION_COUNT_MAX);

export const createGenerationTaskRequestSchema = z.object({
  spaceId: z.string().uuid(),
  sessionId: z.string().uuid().optional().nullable(),
  turnId: z.string().uuid().optional().nullable(),
  model: z.string().min(1),
  content: z.array(generationContentBlockSchema),
  parameters: z.record(z.string(), z.unknown()).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  count: generationCountSchema.optional(),
});

const estimateMediaBlockSchema = <T extends "image" | "video" | "audio" | "3d">(type: T) =>
  z.object({ type: z.literal(type), source: generationSourceSchema.optional(), meta: metaSchema.optional() });

export const estimateGenerationRequestSchema = z.object({
  spaceId: z.string().uuid(),
  model: z.string().min(1),
  content: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), text: z.string(), meta: metaSchema.optional() }),
    estimateMediaBlockSchema("image"),
    estimateMediaBlockSchema("video"),
    estimateMediaBlockSchema("audio"),
    estimateMediaBlockSchema("3d"),
  ])).optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  count: generationCountSchema.optional(),
});

export type CreateGenerationTaskRequestInput = z.infer<typeof createGenerationTaskRequestSchema>;

/**
 * Validates a request against its model declaration, including the operation it selects, and returns the
 * resolved parameters. Throws `GenerationValidationError` for content or parameters the model does not accept.
 */
export function resolveGenerationRequestParameters(
  declaration: GenerationModelDeclaration,
  request: Pick<GenerateRequest, "model" | "content" | "parameters" | "meta">,
): Record<string, unknown> | undefined {
  return createGenerationClient({ models: [declaration], includeBuiltinModels: false }).validate({
    model: request.model,
    content: request.content,
    parameters: request.parameters,
    meta: request.meta,
  }).parameters;
}
