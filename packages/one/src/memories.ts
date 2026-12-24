import { oneMemories } from "@deniai/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { OneMemory } from "./contract";
import { OneError } from "./errors";
import { createId } from "./ids";
import { db } from "./runtime";

/** Memory is sent with every task, so it stays small. */
export const MAX_MEMORIES = 100;
export const MAX_MEMORY_LENGTH = 500;

function toMemory(row: typeof oneMemories.$inferSelect): OneMemory {
  return { id: row.id, text: row.text, createdAt: row.createdAt.toISOString() };
}

/** What One knows about the person, oldest first. */
export async function listMemories(userId: string): Promise<OneMemory[]> {
  const rows = await db
    .select()
    .from(oneMemories)
    .where(eq(oneMemories.userId, userId))
    .orderBy(asc(oneMemories.createdAt), asc(oneMemories.id));
  return rows.map(toMemory);
}

/** Save one fact (the `remember` tool). */
export async function addMemory(userId: string, text: string): Promise<OneMemory> {
  const value = text.trim().replace(/\s+/g, " ");
  if (!value) throw new OneError("invalid_request", "There is nothing to remember.");
  if (value.length > MAX_MEMORY_LENGTH) {
    throw new OneError(
      "invalid_request",
      `A memory can be at most ${MAX_MEMORY_LENGTH} characters. Save a shorter fact.`,
    );
  }
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(oneMemories)
    .where(eq(oneMemories.userId, userId));
  if (count >= MAX_MEMORIES) {
    throw new OneError(
      "invalid_request",
      `Memory is full (${MAX_MEMORIES} entries). Forget something that no longer matters first.`,
    );
  }
  const [row] = await db
    .insert(oneMemories)
    .values({ id: createId("mem"), userId, text: value })
    .returning();
  return toMemory(row);
}

/** Forget the given memories and return what is left. Unknown ids are ignored. */
export async function forgetMemories(userId: string, ids: string[]): Promise<OneMemory[]> {
  const wanted = ids.filter((id) => typeof id === "string" && id);
  if (wanted.length > 0) {
    await db
      .delete(oneMemories)
      .where(and(eq(oneMemories.userId, userId), inArray(oneMemories.id, wanted)));
  }
  return listMemories(userId);
}
