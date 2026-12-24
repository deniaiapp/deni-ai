import { oneAgents, oneMessages } from "@deniai/db";
import { and, asc, desc, eq, gt, ne } from "drizzle-orm";

import { loadAgent, type AgentRow } from "./agent-store";
import type { OneMessage, OneMessageMetadata } from "./contract";
import { createId } from "./ids";
import { db, type OneDatabase } from "./runtime";

/**
 * The account's one conversation (`one_messages`): a row per AI SDK `UIMessage`, ordered
 * by `seq`. The client sends only its newest message and reads the rest from here, so what
 * is stored is what a reload shows.
 */

type MessageRow = typeof oneMessages.$inferSelect;
type Writer = Pick<OneDatabase, "insert">;

/** A stored message with its place in the conversation. */
export type StoredMessage = OneMessage & { seq: number };

/** The client gets the newest messages; older ones stay in the database. */
const CLIENT_MESSAGES = 300;
/** A tool output larger than this is cut down for the client, which only previews it. */
const CLIENT_OUTPUT_LIMIT = 4_000;

function toMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    role: row.role,
    parts: row.parts as OneMessage["parts"],
    metadata: {
      ...(row.metadata as OneMessageMetadata | null),
      createdAt:
        (row.metadata as OneMessageMetadata | null)?.createdAt ?? row.createdAt.toISOString(),
    },
    seq: row.seq,
  };
}

function withoutSeq({ seq: _seq, ...message }: StoredMessage): OneMessage {
  return message;
}

function slimOutput(output: unknown): unknown {
  const json = typeof output === "string" ? output : (JSON.stringify(output) ?? "");
  if (json.length <= CLIENT_OUTPUT_LIMIT) return output;
  const preview = `${json.slice(0, CLIENT_OUTPUT_LIMIT)}…`;
  return typeof output === "string" ? preview : { truncated: true, preview };
}

/** A message as the client needs it: large tool outputs are previews. */
function forClient(message: StoredMessage): OneMessage {
  const parts = message.parts.map((part) => {
    const isTool = part.type.startsWith("tool-") || part.type === "dynamic-tool";
    if (!isTool || !("output" in part) || part.output === undefined) return part;
    return { ...part, output: slimOutput(part.output) } as typeof part;
  });
  return { ...withoutSeq(message), parts };
}

/** The conversation as the client shows it, oldest first. */
export async function listMessages(userId: string): Promise<OneMessage[]> {
  const rows = await db
    .select()
    .from(oneMessages)
    .where(eq(oneMessages.userId, userId))
    .orderBy(desc(oneMessages.seq))
    .limit(CLIENT_MESSAGES);
  return rows.reverse().map((row) => forClient(toMessage(row)));
}

/** Insert a message, or replace the parts and metadata of the one with its id. */
export async function saveMessage(userId: string, message: OneMessage, database: Writer = db) {
  const now = new Date();
  const metadata = {
    ...message.metadata,
    createdAt: message.metadata?.createdAt ?? now.toISOString(),
  };
  const parts = message.parts as Record<string, unknown>[];
  await database
    .insert(oneMessages)
    .values({ userId, id: message.id, role: message.role, parts, metadata })
    .onConflictDoUpdate({
      target: [oneMessages.userId, oneMessages.id],
      set: { parts, metadata, updatedAt: now },
    });
}

export async function findMessage(userId: string, id: string): Promise<StoredMessage | null> {
  const [row] = await db
    .select()
    .from(oneMessages)
    .where(and(eq(oneMessages.userId, userId), eq(oneMessages.id, id)))
    .limit(1);
  return row ? toMessage(row) : null;
}

/** The newest message the model can see (not a marker), if any. */
export async function latestMessage(userId: string): Promise<StoredMessage | null> {
  const [row] = await db
    .select()
    .from(oneMessages)
    .where(and(eq(oneMessages.userId, userId), ne(oneMessages.role, "system")))
    .orderBy(desc(oneMessages.seq))
    .limit(1);
  return row ? toMessage(row) : null;
}

/**
 * What the model is sent: the messages after the summary and after the last "start
 * fresh", without markers. The summary itself goes into the instructions.
 */
export async function modelHistory(userId: string, agent: AgentRow): Promise<StoredMessage[]> {
  const from = Math.max(agent.contextFromSeq, agent.summary?.throughSeq ?? 0);
  const rows = await db
    .select()
    .from(oneMessages)
    .where(
      and(
        eq(oneMessages.userId, userId),
        gt(oneMessages.seq, from),
        ne(oneMessages.role, "system"),
      ),
    )
    .orderBy(asc(oneMessages.seq));
  return rows.map(toMessage);
}

export async function markRead(userId: string): Promise<void> {
  await db
    .update(oneAgents)
    .set({ unread: false, updatedAt: new Date() })
    .where(eq(oneAgents.userId, userId));
}

/**
 * Start fresh. With `clear` the history is deleted. Without it the history stays on
 * screen and a marker shows where the model's context starts again. Memory, schedules and
 * files are kept either way.
 */
export async function resetConversation(
  userId: string,
  options: { clear?: boolean } = {},
): Promise<OneMessage[]> {
  await loadAgent(userId);
  await db.transaction(async (tx) => {
    let contextFromSeq = 0;
    if (options.clear) {
      await tx.delete(oneMessages).where(eq(oneMessages.userId, userId));
    } else {
      const [marker] = await tx
        .insert(oneMessages)
        .values({
          userId,
          id: createId("msg"),
          role: "system",
          parts: [],
          metadata: { contextReset: true, createdAt: new Date().toISOString() },
        })
        .returning({ seq: oneMessages.seq });
      contextFromSeq = marker.seq;
    }
    await tx
      .update(oneAgents)
      .set({ contextFromSeq, summary: null, unread: false, updatedAt: new Date() })
      .where(eq(oneAgents.userId, userId));
  });
  return listMessages(userId);
}
