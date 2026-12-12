import { generateText, type UIMessage } from "ai";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db/drizzle";
import { chats } from "@/db/schema";
import { env } from "@/env";
import { stringifyForJsonb } from "@/lib/jsonb";
import {
  readStoredMessages,
  markChatRowsWriter,
  syncChatMessageRows,
  syncLastChatMessageRow,
} from "@/lib/chat-message-rows";
import { createDeniUtilityModel } from "@deniai/ai/deni-api";

const TITLE_TIMEOUT_MS = 15_000;

type ChatUpdateFields = Partial<typeof chats.$inferInsert>;

export async function generateTitle(messages: UIMessage[]): Promise<string> {
  const userMessage = messages.find((m) => m.role === "user");
  if (!userMessage) {
    return "New Chat";
  }

  // Extract text content from parts
  const textParts = userMessage.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join(" ");

  if (!textParts) {
    return "New Chat";
  }

  const apiKey = env.DENI_API_KEY?.trim();
  if (!apiKey) {
    return "New Chat";
  }

  const { text } = await generateText({
    model: createDeniUtilityModel({ apiKey, baseURL: env.DENI_API_BASE_URL }),
    system:
      "You are a title generator. Generate a short, concise title (max 50 characters) for the conversation based on the user's first message. Output only the title, nothing else. No quotes, no explanation.",
    prompt: textParts.slice(0, 500),
    // The chat response waits for the title; a stalled call must not hold it open.
    abortSignal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
  });

  return text.trim().slice(0, 50) || "New Chat";
}

/**
 * The chat row with its full transcript, read from `chat_messages` when the
 * chat has complete rows and from the jsonb array otherwise.
 */
export async function getChatById(id: string, userId: string) {
  const [chat] = await db
    .select({
      id: chats.id,
      uid: chats.uid,
      projectId: chats.projectId,
      activeGenerationId: chats.activeGenerationId,
      stopRequestedAt: chats.stopRequestedAt,
      title: chats.title,
      pinned: chats.pinned,
      folder: chats.folder,
      tags: chats.tags,
      created_at: chats.created_at,
      updated_at: chats.updated_at,
    })
    .from(chats)
    .where(and(eq(chats.id, id), eq(chats.uid, userId)));
  if (!chat) return undefined;
  const stored = await readStoredMessages(db, id, userId, (total) => ({ start: 0, end: total }));
  return { ...chat, messages: stored?.messages ?? [] };
}

/**
 * Load only the fields needed before starting a generation.
 *
 * The message history is already supplied by the client request, so reading
 * the JSONB transcript here only adds database decoding and transfer cost.
 */
export async function getChatGenerationContextById(id: string, userId: string) {
  const [chat] = await db
    .select({
      id: chats.id,
      title: chats.title,
      projectId: chats.projectId,
    })
    .from(chats)
    .where(and(eq(chats.id, id), eq(chats.uid, userId)))
    .limit(1);
  return chat;
}

type ChatUpdateOptions = {
  expectedGenerationId?: string | null;
  nextGenerationId?: string | null;
  /** The model this send uses, remembered for the conversation. */
  model?: string;
};

function chatRowWhere(id: string, userId: string, expectedGenerationId?: string | null) {
  return expectedGenerationId !== undefined
    ? sql`${chats.id} = ${id} AND ${chats.uid} = ${userId} AND ${chats.activeGenerationId} = ${expectedGenerationId}`
    : and(eq(chats.id, id), eq(chats.uid, userId));
}

function jsonbSetLastMessage(message: UIMessage) {
  const payload = stringifyForJsonb(message);
  return sql`jsonb_set(
    ${chats.messages},
    ARRAY[(jsonb_array_length(${chats.messages}) - 1)::text],
    ${payload}::jsonb
  )`;
}

/**
 * Write the transcript (and optionally the title and active generation).
 * Returns the row's latest stop time, so registering a generation also tells
 * whether a stop was recorded meanwhile.
 */
export async function updateChat(
  id: string,
  userId: string,
  messages: UIMessage[],
  title?: string,
  options?: ChatUpdateOptions,
) {
  const updates: ChatUpdateFields = {
    // Round-trip keeps parts/metadata intact while stripping NULs and ensuring the payload is serializable for JSONB
    messages: JSON.parse(stringifyForJsonb(messages)) as UIMessage[],
    updated_at: new Date(),
  };

  if (title) {
    updates.title = title;
  }

  if (options?.nextGenerationId !== undefined) {
    updates.activeGenerationId = options.nextGenerationId;
  }

  if (options?.model) {
    updates.model = options.model;
  }

  const updatedChat = await db.transaction(async (tx) => {
    await markChatRowsWriter(tx);
    const [row] = await tx
      .update(chats)
      .set(updates)
      .where(chatRowWhere(id, userId, options?.expectedGenerationId))
      .returning({ id: chats.id, stopRequestedAt: chats.stopRequestedAt });
    if (row) await syncChatMessageRows(tx, [row.id]);
    return row;
  });

  if (!updatedChat) {
    throw new Error("Chat not found");
  }

  return updatedChat;
}

/** Rewrite only the last JSONB element so streaming does not reserialize the transcript. */
export async function replaceLastChatMessage(
  id: string,
  userId: string,
  message: UIMessage,
  options?: { expectedGenerationId?: string | null },
) {
  const updatedChat = await db.transaction(async (tx) => {
    await markChatRowsWriter(tx);
    const [row] = await tx
      .update(chats)
      .set({
        messages: jsonbSetLastMessage(message),
        updated_at: new Date(),
      })
      .where(chatRowWhere(id, userId, options?.expectedGenerationId))
      .returning({ id: chats.id });
    if (row) await syncLastChatMessageRow(tx, row.id);
    return row;
  });

  if (!updatedChat) {
    throw new Error("Chat not found");
  }

  return updatedChat.id;
}

/**
 * Record a stop's arrival time on the chat row, keeping a later one. A request
 * that arrived before the stop sees it when it registers its generation, on any
 * instance. Call this before reading the active generation to stop: either that
 * read sees a generation registered meanwhile, or its registration sees this.
 */
export async function recordChatStopRequestedAt(id: string, userId: string, requestedAt: Date) {
  await db
    .update(chats)
    .set({ stopRequestedAt: requestedAt })
    .where(
      and(
        eq(chats.id, id),
        eq(chats.uid, userId),
        or(isNull(chats.stopRequestedAt), lt(chats.stopRequestedAt, requestedAt)),
      ),
    );
}

/**
 * Stop the generation that is active right now, in one guarded statement.
 *
 * A new generation may start between the read and the write, so the update only
 * applies while the captured generation is still the active one. The pending flag
 * is removed from the stored last message in SQL instead of writing back a
 * snapshot, which would replace a newer transcript tail or a newer partial answer.
 *
 * Returns the stopped generation id (`null` when none was active), or `undefined`
 * when the chat does not exist or a newer generation took over.
 */
export async function stopActiveChatGeneration(id: string, userId: string) {
  const [chat] = await db
    .select({ activeGenerationId: chats.activeGenerationId })
    .from(chats)
    .where(and(eq(chats.id, id), eq(chats.uid, userId)))
    .limit(1);
  if (!chat) return undefined;

  const generationId = chat.activeGenerationId;
  const lastIndex = sql`(jsonb_array_length(${chats.messages}) - 1)::text`;
  const lastIsPendingAssistant = sql`(
    jsonb_typeof(${chats.messages}) = 'array'
    AND ${chats.messages}->-1->>'role' = 'assistant'
    AND ${chats.messages}->-1->'metadata'->'pending' = 'true'::jsonb
  )`;
  const stopped = await db.transaction(async (tx) => {
    await markChatRowsWriter(tx);
    const [row] = await tx
      .update(chats)
      .set({
        activeGenerationId: null,
        updated_at: new Date(),
        messages: sql`CASE WHEN ${lastIsPendingAssistant}
        THEN ${chats.messages} #- ARRAY[${lastIndex}, 'metadata', 'pending']
        ELSE ${chats.messages}
      END`,
      })
      .where(
        and(
          eq(chats.id, id),
          eq(chats.uid, userId),
          generationId === null
            ? isNull(chats.activeGenerationId)
            : eq(chats.activeGenerationId, generationId),
        ),
      )
      .returning({ id: chats.id });
    if (row) await syncLastChatMessageRow(tx, row.id);
    return row;
  });

  return stopped ? generationId : undefined;
}

/**
 * Put back the transcript a stopped regenerate replaced, when it stopped before
 * any answer content. Applies only while no generation is active and the stored
 * tail is still that regenerate's empty answer, so a newer generation or a newer
 * transcript is never overwritten.
 */
export async function restoreStoppedRegeneration(
  id: string,
  userId: string,
  responseMessageId: string,
  messages: UIMessage[],
) {
  const restored = await db.transaction(async (tx) => {
    await markChatRowsWriter(tx);
    const [row] = await tx
      .update(chats)
      .set({
        messages: JSON.parse(stringifyForJsonb(messages)) as UIMessage[],
        updated_at: new Date(),
      })
      .where(
        and(
          eq(chats.id, id),
          eq(chats.uid, userId),
          isNull(chats.activeGenerationId),
          sql`jsonb_typeof(${chats.messages}) = 'array'
          AND ${chats.messages}->-1->>'id' = ${responseMessageId}
          AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(${chats.messages}->-1->'parts', '[]'::jsonb)) AS part
            WHERE part->>'type' <> 'step-start'
          )`,
        ),
      )
      .returning({ id: chats.id });
    if (row) await syncChatMessageRows(tx, [row.id]);
    return row;
  });

  return Boolean(restored);
}

export async function clearChatGenerationState(
  id: string,
  userId: string,
  generationId: string,
  lastMessage?: UIMessage,
  title?: string,
) {
  const updates: {
    updated_at: Date;
    activeGenerationId: null;
    title?: string;
    messages?: ReturnType<typeof jsonbSetLastMessage>;
  } = {
    updated_at: new Date(),
    activeGenerationId: null,
  };

  if (lastMessage) {
    updates.messages = jsonbSetLastMessage(lastMessage);
  }

  if (title) {
    updates.title = title;
  }

  const updatedChat = await db.transaction(async (tx) => {
    await markChatRowsWriter(tx);
    const [row] = await tx
      .update(chats)
      .set(updates)
      .where(
        and(eq(chats.id, id), eq(chats.uid, userId), eq(chats.activeGenerationId, generationId)),
      )
      .returning({ id: chats.id });
    if (row && lastMessage) await syncLastChatMessageRow(tx, row.id);
    return row;
  });

  return updatedChat?.id ?? null;
}

export async function isChatGenerationActive(id: string, userId: string, generationId: string) {
  const [chat] = await db
    .select({ activeGenerationId: chats.activeGenerationId })
    .from(chats)
    .where(and(eq(chats.id, id), eq(chats.uid, userId)))
    .limit(1);

  return chat?.activeGenerationId === generationId;
}
