import { oneAgents } from "@deniai/db";
import { eq } from "drizzle-orm";

import { db } from "./runtime";

export type AgentRow = typeof oneAgents.$inferSelect;

/** The account's `one_agents` row, created on first use. */
export async function loadAgent(userId: string): Promise<AgentRow> {
  const [existing] = await db.select().from(oneAgents).where(eq(oneAgents.userId, userId)).limit(1);
  if (existing) return existing;
  // Two first requests at once both insert; the loser reads the winner's row.
  await db.insert(oneAgents).values({ userId }).onConflictDoNothing();
  const [created] = await db.select().from(oneAgents).where(eq(oneAgents.userId, userId)).limit(1);
  if (!created) throw new Error("Could not create the Deni One agent row");
  return created;
}

export async function patchAgent(
  userId: string,
  patch: Partial<Omit<AgentRow, "userId" | "createdAt" | "updatedAt">>,
) {
  await db
    .update(oneAgents)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(oneAgents.userId, userId));
}
