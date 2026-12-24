import { z } from "zod";
import { chatMessageSchema } from "./chats.js";
import { reasoningEffortSchema } from "./models.js";

/** Generation settings of one side of a model comparison. */
export const comparisonSettingsSchema = z.object({
  reasoningEffort: reasoningEffortSchema.default("high"),
  webSearch: z.boolean().default(false),
  deepResearch: z.boolean().default(false),
  proMode: z.boolean().default(false),
  fastMode: z.boolean().default(false),
  enabledTools: z
    .array(z.enum(["search", "browse"]))
    .max(2)
    .default(["search", "browse"]),
});
export type ComparisonSettings = z.infer<typeof comparisonSettingsSchema>;

/** `GET /api/client/v1/comparisons`: newest first. */
export const comparisonListResponseSchema = z.object({
  comparisons: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      leftName: z.string(),
      rightName: z.string(),
      updatedAt: z.string().describe("ISO 8601 timestamp"),
    }),
  ),
});
export type ComparisonListResponse = z.infer<typeof comparisonListResponseSchema>;

const comparisonSides = {
  leftModel: z.string().min(1).max(120),
  rightModel: z.string().min(1).max(120),
  leftSettings: comparisonSettingsSchema,
  rightSettings: comparisonSettingsSchema,
};

/** `GET /api/client/v1/comparisons/:id` */
export const comparisonDetailSchema = z.object({
  id: z.string(),
  title: z.string(),
  leftName: z.string(),
  rightName: z.string(),
  ...comparisonSides,
  leftMessages: z.array(chatMessageSchema),
  rightMessages: z.array(chatMessageSchema),
});
export type ComparisonDetail = z.infer<typeof comparisonDetailSchema>;

const transcript = z.array(z.record(z.string(), z.unknown())).min(2).max(200);

/**
 * `POST /api/client/v1/comparisons` (new) and `PUT /comparisons/:id` (replace).
 * Both transcripts hold the same questions; needs the Pro tier.
 */
export const saveComparisonBodySchema = z.object({
  ...comparisonSides,
  leftMessages: transcript,
  rightMessages: transcript,
});
export type SaveComparisonBody = z.infer<typeof saveComparisonBodySchema>;

/** `POST /api/client/v1/comparisons/continue`: keep one side as an ordinary chat. */
export const continueComparisonBodySchema = z.object({ messages: transcript });
export type ContinueComparisonBody = z.infer<typeof continueComparisonBodySchema>;

/** The id of the row a comparison endpoint wrote. */
export const createdIdSchema = z.object({ id: z.string() });
export type CreatedId = z.infer<typeof createdIdSchema>;
