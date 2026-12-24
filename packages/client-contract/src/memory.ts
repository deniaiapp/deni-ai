import { z } from "zod";

/** Personalization the answers follow. Values match the web app's Personalize page. */
export const memoryProfileSchema = z.object({
  instructions: z.string().trim().max(4000),
  tone: z.enum(["concise", "balanced", "detailed"]),
  friendliness: z.enum(["neutral", "friendly", "very-friendly"]),
  warmth: z.enum(["neutral", "warm", "very-warm"]),
  emojiStyle: z.enum(["none", "light", "expressive"]),
  /** Save useful facts from chats automatically. */
  autoMemory: z.boolean(),
});
export type MemoryProfile = z.infer<typeof memoryProfileSchema>;

export const memoryItemSchema = z.object({
  id: z.string(),
  content: z.string(),
  /** `manual`: written by the user; anything else was saved from a chat. */
  source: z.string(),
});
export type MemoryItem = z.infer<typeof memoryItemSchema>;

/**
 * `GET /api/client/v1/memory`; `PUT /memory/profile` (body:
 * {@link memoryProfileSchema}), `POST /memory/items` and
 * `DELETE /memory/items[/:id]` answer with the state after the change.
 * Only available while `bootstrap.features.memory` is true.
 */
export const memoryResponseSchema = z.object({
  profile: memoryProfileSchema,
  items: z.array(memoryItemSchema),
  itemLimit: z.number().int(),
});
export type MemoryResponse = z.infer<typeof memoryResponseSchema>;

export const addMemoryItemBodySchema = z.object({
  content: z.string().trim().min(1).max(240),
});
export type AddMemoryItemBody = z.infer<typeof addMemoryItemBodySchema>;
