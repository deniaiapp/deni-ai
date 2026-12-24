import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
} from "ai";

import { buildInstructions, createTools, toolApproval } from "./agent";
import { loadAgent, patchAgent } from "./agent-store";
import { compactHistory } from "./compaction";
import type { OneChatRequest, OneMessage } from "./contract";
import {
  findMessage,
  latestMessage,
  modelHistory,
  saveMessage,
  type StoredMessage,
} from "./conversation";
import { errorMessage, isOneError, OneError } from "./errors";
import { createId } from "./ids";
import { listMemories } from "./memories";
import { resolveModel } from "./model";
import { parseOneMode } from "./mode";
import { oneCapabilities, oneLogger } from "./runtime";
import { assertUsageRemaining, beginModelUsage } from "./usage";

/** Model steps (a reply, or a round of tool calls) one turn may take. */
const MAX_STEPS = 30;
const MAX_MESSAGE_LENGTH = 100_000;
const MAX_ID_LENGTH = 200;
/** A turn that never reported its end stops blocking the next one after this long. */
const TURN_TIMEOUT_MS = 10 * 60_000;

/** How long a stopped turn waits for its last step's usage before it settles. */
const ABORT_SETTLE_DELAY_MS = 2_000;

/** Accounts with a turn streaming in this process, by start time. */
const streaming = new Map<string, number>();

type ToolPart = {
  type: string;
  toolCallId?: string;
  state?: string;
  approval?: { id?: string; approved?: boolean; reason?: string };
};

const isToolPart = (part: { type: string }): part is ToolPart =>
  part.type.startsWith("tool-") || part.type === "dynamic-tool";

const invalid = (message: string) => new OneError("invalid_request", message);

/** A new message of the person: only its text is kept, whatever else the client sent. */
function userMessage(incoming: OneMessage): OneMessage {
  const text = incoming.parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => (part as { text: string }).text)
    .join("\n")
    .trim();
  if (!text) throw invalid("The message is empty.");
  if (text.length > MAX_MESSAGE_LENGTH) throw invalid("The message is too long.");
  return {
    id: incoming.id,
    role: "user",
    parts: [{ type: "text", text }],
    metadata: { createdAt: new Date().toISOString() },
  };
}

/**
 * The stored assistant message with the person's answers to its approval cards applied.
 * Only the answers are taken from the client: the calls and their inputs are the stored
 * ones, so a client cannot approve something other than what was asked.
 */
function withApprovalAnswers(stored: StoredMessage, incoming: OneMessage): OneMessage {
  const answers = new Map<string, { approved: boolean; reason?: string }>();
  for (const part of incoming.parts) {
    if (!isToolPart(part) || part.state !== "approval-responded") continue;
    const approval = part.approval;
    if (approval?.id && typeof approval.approved === "boolean") {
      answers.set(approval.id, {
        approved: approval.approved,
        ...(typeof approval.reason === "string" ? { reason: approval.reason.slice(0, 500) } : {}),
      });
    }
  }
  let answered = 0;
  const parts = stored.parts.map((part) => {
    if (!isToolPart(part) || part.state !== "approval-requested" || !part.approval?.id) return part;
    const answer = answers.get(part.approval.id);
    if (!answer) return part;
    answered++;
    return { ...part, state: "approval-responded", approval: { id: part.approval.id, ...answer } };
  });
  if (answered === 0) throw invalid("There is no approval to answer in this message.");
  return { id: stored.id, role: stored.role, metadata: stored.metadata, parts } as OneMessage;
}

/**
 * The person wrote something new instead of answering the approval cards of the last
 * reply: those calls are closed as denied, so the cards do not stay open forever.
 */
async function closeOpenApprovals(userId: string) {
  const last = await latestMessage(userId);
  if (last?.role !== "assistant") return;
  let closed = 0;
  const parts = last.parts.map((part) => {
    if (!isToolPart(part) || part.state !== "approval-requested" || !part.approval?.id) return part;
    closed++;
    return {
      ...part,
      state: "output-denied",
      approval: {
        id: part.approval.id,
        approved: false,
        reason: "The person sent a new message instead of approving this.",
      },
    };
  });
  if (closed > 0) {
    await saveMessage(userId, {
      id: last.id,
      role: last.role,
      metadata: last.metadata,
      parts,
    } as OneMessage);
  }
}

/** Store the newest message of the request: a new user message or approval answers. */
async function saveIncoming(userId: string, body: OneChatRequest) {
  const incoming = body.messages?.at(-1);
  if (
    !incoming ||
    typeof incoming.id !== "string" ||
    !incoming.id ||
    incoming.id.length > MAX_ID_LENGTH ||
    !Array.isArray(incoming.parts)
  ) {
    throw invalid("The request has no message.");
  }
  const stored = await findMessage(userId, incoming.id);
  if (incoming.role === "user") {
    if (stored && stored.role !== "user") throw invalid("That message id is already in use.");
    await closeOpenApprovals(userId);
    await saveMessage(userId, userMessage(incoming));
    return;
  }
  if (incoming.role !== "assistant" || !stored || stored.role !== "assistant") {
    throw invalid("The request has no message to answer.");
  }
  // Only the last reply can still be waiting: the model continues from the end.
  if ((await latestMessage(userId))?.id !== stored.id) {
    throw invalid("That approval is no longer open.");
  }
  await saveMessage(userId, withApprovalAnswers(stored, incoming));
}

function errorResponse(error: OneError) {
  return Response.json({ error: error.code, message: error.message }, { status: error.status });
}

/**
 * The streaming endpoint of the conversation (`POST /api/one/chat`), for the AI SDK
 * `useChat` transport. The host authenticates and rate-limits; `ctx.userId` is the Deni AI
 * user. The body is an {@link OneChatRequest} carrying only the newest message: a new
 * message of the person, or the assistant message whose approval cards they answered. The
 * history is read from the database and every message is stored, so a reload shows the
 * same conversation.
 *
 * Answers a UI message stream, or before the stream starts JSON `{ error, message }`:
 * 400 `invalid_request`, 402 `usage_limit`, 409 `busy`, 503 `llm_unconfigured`.
 */
export async function handleChat(
  request: Request,
  ctx: { userId: string; locale: "en" | "ja" },
): Promise<Response> {
  const { userId } = ctx;
  const startedAt = streaming.get(userId);
  if (startedAt && Date.now() - startedAt < TURN_TIMEOUT_MS) {
    return errorResponse(new OneError("busy", "One is still working on your last message."));
  }
  const started = Date.now();
  streaming.set(userId, started);
  // Only this turn's own entry: a later turn may already hold the slot.
  const release = () => {
    if (streaming.get(userId) === started) streaming.delete(userId);
  };
  // Stop (or a closed tab) aborts the request; the stream's `onEnd` may then never run.
  request.signal.addEventListener("abort", release, { once: true });
  try {
    return await startTurn(request, ctx, release);
  } catch (error) {
    release();
    if (isOneError(error)) return errorResponse(error);
    oneLogger().error("[one] chat", error);
    return errorResponse(new OneError("internal_error", "Something went wrong. Try again."));
  }
}

async function startTurn(
  request: Request,
  { userId, locale }: { userId: string; locale: "en" | "ja" },
  release: () => void,
): Promise<Response> {
  const capabilities = oneCapabilities();
  if (!capabilities.llm) {
    throw new OneError("llm_unconfigured", "Deni One is not connected to a language model yet.");
  }
  const body = (await request.json().catch(() => null)) as OneChatRequest | null;
  if (!body || !Array.isArray(body.messages)) throw invalid("The request has no message.");
  await assertUsageRemaining(userId);

  let agent = await loadAgent(userId);
  if (typeof body.mode === "string" && parseOneMode(body.mode) !== agent.mode) {
    await patchAgent(userId, { mode: parseOneMode(body.mode) });
  }
  await saveIncoming(userId, body);
  // The person is here, reading: whatever One wrote while they were away has been seen.
  if (agent.unread) await patchAgent(userId, { unread: false });
  agent = await loadAgent(userId);

  const [memories, history] = await Promise.all([
    listMemories(userId),
    modelHistory(userId, agent),
  ]);
  const compacted = await compactHistory(userId, agent, history);
  const messages: OneMessage[] = compacted.messages.map(({ seq: _seq, ...message }) => message);
  const { model, modelId, providerOptions } = await resolveModel(userId, agent.mode);
  const tools = createTools({ userId, locale }, capabilities);
  // The turn's model usage is a reservation on the shared pool, as a chat request's is.
  const usage = await beginModelUsage(userId, modelId);
  // A stopped turn still pays for what it used; the wait lets the last step report first.
  request.signal.addEventListener(
    "abort",
    () => void setTimeout(() => void usage.settle(), ABORT_SETTLE_DELAY_MS),
    { once: true },
  );

  try {
    const result = streamText({
      model,
      instructions: buildInstructions({
        agent,
        memories,
        summary: compacted.summary,
        capabilities,
        locale,
      }),
      messages: await convertToModelMessages(messages),
      tools,
      toolApproval: toolApproval({ userId, background: false }),
      // The loop also stops once the pool and the Max Mode credits are spent.
      stopWhen: [isStepCount(MAX_STEPS), () => usage.isSpent()],
      providerOptions,
      abortSignal: request.signal,
      onStepEnd: (step) => usage.add(step),
      onError: async ({ error }) => {
        oneLogger().error("[one] chat stream", errorMessage(error));
        await usage.settle();
      },
    });
    const stream = createUIMessageStream<OneMessage>({
      execute: ({ writer }) => {
        writer.merge(
          toUIMessageStream({
            stream: result.stream,
            originalMessages: messages,
            generateMessageId: () => createId("msg"),
            // A reply continued after an approval keeps the time it was started.
            messageMetadata: ({ part }) =>
              part.type === "start" && messages.at(-1)?.role !== "assistant"
                ? { createdAt: new Date().toISOString() }
                : undefined,
            onEnd: async ({ responseMessage }) => {
              try {
                await usage.settle();
                // A turn stopped before it produced anything leaves nothing to show.
                if (responseMessage.parts.length > 0) await saveMessage(userId, responseMessage);
              } catch (error) {
                oneLogger().error("[one] save chat response", error);
              } finally {
                release();
              }
            },
          }),
        );
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    await usage.settle();
    throw error;
  }
}
