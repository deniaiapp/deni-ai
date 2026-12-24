import {
  addMemoryItemBodySchema,
  type MemoryProfile,
  memoryProfileSchema,
  type MemoryResponse,
} from "@deniai/client-contract";
import { MEMORY_ITEM_LIMIT } from "@/lib/memory";
import { caller, clientJson, type ClientRequestContext, readBody } from "./context";

/** `/memory/*` of the native client API, over the `memory` tRPC router. */

export async function getMemory(context: ClientRequestContext) {
  const { profile, items } = await (await caller(context)).memory.get();
  const body: MemoryResponse = {
    profile: {
      instructions: profile.instructions,
      tone: profile.tone as MemoryProfile["tone"],
      friendliness: profile.friendliness as MemoryProfile["friendliness"],
      warmth: profile.warmth as MemoryProfile["warmth"],
      emojiStyle: profile.emojiStyle as MemoryProfile["emojiStyle"],
      autoMemory: profile.autoMemory,
    },
    items: items.map(({ id, content, source }) => ({ id, content, source })),
    itemLimit: MEMORY_ITEM_LIMIT,
  };
  return clientJson(body);
}

export async function putMemoryProfile(context: ClientRequestContext) {
  const profile = await readBody(context.request, memoryProfileSchema);
  await (await caller(context)).memory.upsertProfile(profile);
  return getMemory(context);
}

export async function addMemoryItem(context: ClientRequestContext) {
  const input = await readBody(context.request, addMemoryItemBodySchema);
  await (await caller(context)).memory.addItem(input);
  return getMemory(context);
}

export async function deleteMemoryItem(context: ClientRequestContext, [id]: string[]) {
  await (await caller(context)).memory.deleteItem({ id: id! });
  return getMemory(context);
}

export async function clearMemoryItems(context: ClientRequestContext) {
  await (await caller(context)).memory.clearItems();
  return getMemory(context);
}
