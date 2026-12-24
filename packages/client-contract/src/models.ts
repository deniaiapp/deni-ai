import { z } from "zod";

export const reasoningEffortSchema = z.enum([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

/** A retirement or shutdown its provider announced. */
export const modelDeprecationSchema = z.object({
  /** ISO calendar date (`YYYY-MM-DD`). */
  date: z.string(),
  kind: z.enum(["retirement", "shutdown"]),
  /** The date is the earliest possible one, not a confirmed one. */
  tentative: z.boolean(),
});
export type ClientModelDeprecation = z.infer<typeof modelDeprecationSchema>;

/** A limited-time discount on how the model's tokens count toward usage. */
export const modelPromotionSchema = z.object({
  percentOff: z.number().int().min(1).max(99),
  endsAt: z.string().describe("ISO 8601 timestamp: the first moment it no longer applies"),
});
export type ClientModelPromotion = z.infer<typeof modelPromotionSchema>;

/** One model the account may use. */
export const clientModelSchema = z.object({
  /** Model id sent as `model` to `POST /api/chat`. */
  id: z.string(),
  name: z.string(),
  author: z.string(),
  description: z.string().nullable(),
  /** Shown first in the picker. */
  featured: z.boolean(),
  /** Reasoning efforts the model accepts; empty when it has no effort control. */
  efforts: z.array(reasoningEffortSchema),
  contextWindow: z.number().int().positive().nullable(),
  /** Each token counts this tier's multiplier toward the usage pool (1-5). */
  usageTier: z.number().int().min(1).max(5),
  /** Pro reasoning mode can be turned on (`proMode: true`) for this account. */
  supportsProMode: z.boolean(),
  supportsFastMode: z.boolean(),
  /** Upcoming retirement, as an ISO calendar date; null when none is announced. */
  retiresOn: z.string().nullable(),
  deprecation: modelDeprecationSchema.nullable(),
  promotion: modelPromotionSchema.nullable(),
  /** An older model, listed under "Legacy models" in the picker. */
  legacy: z.boolean(),
});
export type ClientModel = z.infer<typeof clientModelSchema>;

/** `GET /api/client/v1/models`: the models this account's plan includes. */
export const modelsResponseSchema = z.object({
  /** The server default; use `preferences.preferredModel` first when it is set. */
  defaultModel: z.string(),
  models: z.array(clientModelSchema),
});
export type ModelsResponse = z.infer<typeof modelsResponseSchema>;
